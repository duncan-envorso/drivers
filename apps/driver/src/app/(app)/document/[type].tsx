import { DOCUMENT_INFO, DOCUMENT_TYPES, daysUntil, parseTypedDate, type DocumentType } from '@drivers/shared';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { Badge, Body, Button, Card, ErrorText, Field, useTheme } from '@/components/ui';
import { useDriver } from '@/lib/driver';
import { stateLabel } from '@/lib/labels';
import { uploadDocument, type PickedFile } from '@/lib/upload';

// Photos are compressed to keep uploads small on mobile data.
const PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6 };

function formatDate(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function DocumentScreen() {
  const t = useTheme();
  const { type } = useLocalSearchParams<{ type: string }>();
  const { data } = useDriver();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [expiry, setExpiry] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  if (!DOCUMENT_TYPES.includes(type as DocumentType)) {
    return <Body>Unknown document.</Body>;
  }
  const docType = type as DocumentType;
  const info = DOCUMENT_INFO[docType];
  const entry = data?.documents.find((d) => d.type === docType);
  const state = entry?.state;

  async function takePhoto() {
    setError(null);
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return setError('Allow camera access in your phone settings to take a photo.');
    const result = await ImagePicker.launchCameraAsync(PHOTO_OPTIONS);
    if (!result.canceled) pickImage(result.assets[0]);
  }

  async function choosePhoto() {
    setError(null);
    const result = await ImagePicker.launchImageLibraryAsync(PHOTO_OPTIONS);
    if (!result.canceled) pickImage(result.assets[0]);
  }

  function pickImage(asset: ImagePicker.ImagePickerAsset | undefined) {
    if (!asset) return;
    setFile({ uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg', name: asset.fileName ?? 'photo.jpg' });
  }

  async function choosePdf() {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) setFile({ uri: asset.uri, mimeType: asset.mimeType ?? 'application/pdf', name: asset.name });
  }

  async function upload() {
    if (!data || !file) return;
    setError(null);
    let expiresOn: string | null = null;
    if (expiry.trim()) {
      expiresOn = parseTypedDate(expiry);
      if (!expiresOn) return setError('Type the expiry date like 31/01/2027.');
      if (daysUntil(expiresOn) < 0) return setError('That date has passed. Upload a document that is still valid.');
    }
    setUploading(true);
    try {
      await uploadDocument(data.driver.user_id, docType, file, expiresOn);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed. Try again.');
    } finally {
      setUploading(false);
    }
  }

  const label = state ? stateLabel(state) : null;

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: info.label }} />

      <Card>
        {label && <Badge tone={label.tone}>{label.text}</Badge>}
        <Body style={{ marginTop: 8 }}>{info.hint}</Body>
        {state?.kind === 'rejected' && <ErrorText>Why it was rejected: {state.reason}</ErrorText>}
        {(state?.kind === 'approved' || state?.kind === 'expiring') && state.document.expires_on && (
          <Body muted style={{ marginTop: 8 }}>
            Valid until {formatDate(state.document.expires_on)}. Upload the renewed one before then.
          </Body>
        )}
        {state?.kind === 'pending' && (
          <Body muted style={{ marginTop: 8 }}>
            We&apos;re checking your upload. You can send a different file if you need to.
          </Body>
        )}
      </Card>

      <Card>
        <Button title="Take a photo" onPress={takePhoto} />
        <Button title="Choose a photo" variant="secondary" onPress={choosePhoto} />
        <Button title="Choose a PDF" variant="secondary" onPress={choosePdf} />

        {file && (
          <View style={[styles.preview, { borderColor: t.border }]}>
            {file.mimeType.startsWith('image/') ? (
              <Image source={{ uri: file.uri }} style={styles.image} resizeMode="contain" accessibilityLabel="Selected photo" />
            ) : (
              <Body>{file.name}</Body>
            )}
          </View>
        )}
      </Card>

      {file && (
        <Card>
          <Field
            label={info.expiryRequired ? 'Expiry date on the document' : 'Expiry date, if it has one'}
            value={expiry}
            onChangeText={setExpiry}
            placeholder="31/01/2027"
            keyboardType="numbers-and-punctuation"
          />
          <ErrorText>{error}</ErrorText>
          <Button title="Send for checking" onPress={upload} loading={uploading} />
        </Card>
      )}
      {!file && <ErrorText>{error}</ErrorText>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 48 },
  preview: { marginTop: 12, borderWidth: 1, borderRadius: 10, padding: 8, alignItems: 'center' },
  image: { width: '100%', aspectRatio: 4 / 3 },
});
