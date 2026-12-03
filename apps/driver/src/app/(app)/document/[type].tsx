import { DOCUMENT_INFO, DOCUMENT_TYPES, daysUntil, documentText, parseTypedDate, type DocumentType } from '@drivers/shared';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { Badge, Body, Button, Card, Display, ErrorText, Field, Pair, Screen, TopBar, colors, useLayout } from '@/components/ui';
import { useCopy, useErrorText } from '@/lib/copy';
import { useDriver } from '@/lib/driver';
import { stateLabel } from '@/lib/labels';
import { useLang } from '@/lib/lang';
import { uploadDocument, type PickedFile } from '@/lib/upload';

// Photos are compressed to keep uploads small on mobile data.
const PHOTO_OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6 };

function formatDate(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function DocumentScreen() {
  const c = useCopy();
  const { stack } = useLayout();
  const { lang } = useLang();
  const errorText = useErrorText();
  const { type } = useLocalSearchParams<{ type: string }>();
  const { data } = useDriver();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [expiry, setExpiry] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  if (!DOCUMENT_TYPES.includes(type as DocumentType)) {
    return (
      <Screen bg={colors.chalk}>
        <TopBar onBack={() => router.back()} backLabel={c.back} />
        <Body style={{ padding: 20 }}>{c.unknownDocument}</Body>
      </Screen>
    );
  }
  const docType = type as DocumentType;
  const info = { ...DOCUMENT_INFO[docType], ...documentText(docType, lang) };
  const entry = data?.documents.find((d) => d.type === docType);
  const state = entry?.state;

  async function takePhoto() {
    setError(null);
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return setError(c.cameraDenied);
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
      if (!expiresOn) return setError(c.expiryFormat);
      if (daysUntil(expiresOn) < 0) return setError(c.expiryPassed);
    }
    setUploading(true);
    try {
      await uploadDocument(data.driver.user_id, docType, file, expiresOn);
      router.back();
    } catch (e) {
      setError(errorText(e, c.uploadFailed));
    } finally {
      setUploading(false);
    }
  }

  const label = state ? stateLabel(state, c) : null;

  return (
    <Screen bg={colors.chalk}>
      <TopBar onBack={() => router.back()} backLabel={c.back} />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Display size={28}>{info.label}</Display>
        {label && <Badge tone={label.tone}>{label.text}</Badge>}
        <Body size={17}>{info.hint}</Body>
        {state?.kind === 'rejected' && <ErrorText>{c.rejectedBecause(state.reason)}</ErrorText>}
        {(state?.kind === 'approved' || state?.kind === 'expiring') && state.document.expires_on && (
          <Body muted>{c.validUntil(formatDate(state.document.expires_on))}</Body>
        )}
        {state?.kind === 'pending' && <Body muted>{c.checking}</Body>}

        <View style={{ gap: 10, marginTop: 6 }}>
          <Button title={c.takePhoto} icon="camera" onPress={takePhoto} />
          <Pair>
            <Button title={c.choosePhoto} variant="outline" size="medium" onPress={choosePhoto} style={stack ? null : { flex: 1 }} />
            <Button title={c.choosePdf} icon="file" variant="outline" size="medium" onPress={choosePdf} style={stack ? null : { flex: 1 }} />
          </Pair>
        </View>

        {file && (
          <Card border="ink" style={{ alignItems: 'center' }}>
            {file.mimeType.startsWith('image/') ? (
              <Image source={{ uri: file.uri }} style={styles.image} resizeMode="contain" accessibilityLabel={c.selectedPhoto} />
            ) : (
              <Body bold>{file.name}</Body>
            )}
          </Card>
        )}

        {file && (
          <>
            <Field
              label={info.expiryRequired ? c.expiryRequired : c.expiryOptional}
              value={expiry}
              onChangeText={setExpiry}
              placeholder="31/01/2027"
              keyboardType="numbers-and-punctuation"
            />
            <ErrorText>{error}</ErrorText>
            <Button title={c.sendForChecking} variant="dark" onPress={upload} loading={uploading} />
          </>
        )}
        {!file && <ErrorText>{error}</ErrorText>}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingBottom: 40, gap: 12 },
  image: { width: '100%', aspectRatio: 4 / 3 },
});
