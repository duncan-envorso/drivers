import {
  DOCUMENT_TYPES,
  documentState,
  type ComplianceStatus,
  type DocumentState,
  type DocumentType,
  type DriverDocument,
} from '@drivers/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { HintError } from './errors';
import { supabase } from './supabase';

export interface Driver {
  user_id: string;
  compliance_status: ComplianceStatus;
  is_online: boolean;
  accepts_card: boolean;
}

export interface Vehicle {
  id: string;
  registration: string;
  make: string;
  model: string;
  colour: string | null;
  seats: number;
}

export interface DriverData {
  driver: Driver;
  fullName: string | null;
  phone: string | null;
  vehicle: Vehicle | null;
  documents: { type: DocumentType; state: DocumentState; uploads: DriverDocument[] }[];
}

export async function loadDriver(): Promise<DriverData> {
  // Creates the driver record on first sign-in and refreshes the status.
  const { data: driver, error } = await supabase.rpc('become_driver').single<Driver>();
  if (error) throw error;

  const [profile, vehicle, docs] = await Promise.all([
    supabase.from('profiles').select('full_name, phone').eq('id', driver.user_id).single(),
    supabase.from('vehicles').select('*').eq('driver_id', driver.user_id).maybeSingle<Vehicle>(),
    supabase.from('driver_documents').select('*').order('created_at', { ascending: false }).returns<DriverDocument[]>(),
  ]);
  for (const r of [profile, vehicle, docs]) if (r.error) throw r.error;

  const all = docs.data ?? [];
  return {
    driver,
    fullName: profile.data?.full_name ?? null,
    phone: profile.data?.phone ?? null,
    vehicle: vehicle.data ?? null,
    documents: DOCUMENT_TYPES.map((type) => {
      const uploads = all.filter((d) => d.type === type);
      return { type, uploads, state: documentState(uploads) };
    }),
  };
}

/** Loads the driver's data whenever the screen comes into focus. */
export function useDriver() {
  const [data, setData] = useState<DriverData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadDriver());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  return { data, error, loading, reload, setData };
}

const BLOCKED_MESSAGES: Record<string, string> = {
  compliance_incomplete: 'Upload all your documents before going online.',
  compliance_expired: 'One of your documents has expired. Upload the renewed one to go online.',
  compliance_pending_review: 'We are still checking your documents. You can go online once they are approved.',
};

export async function setOnline(online: boolean): Promise<Driver> {
  const { data, error } = await supabase.rpc('set_driver_online', { p_online: online }).single<Driver>();
  if (error) throw new HintError((error.hint && BLOCKED_MESSAGES[error.hint]) || error.message, error.hint ?? null);
  return data;
}

/** Completed trips and fares since midnight, for the home screen. */
export async function todayStats(driverId: string): Promise<{ rides: number; earnedCents: number }> {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const { data, error } = await supabase
    .from('trips')
    .select('fare_cents')
    .eq('driver_id', driverId)
    .eq('status', 'completed')
    .gte('completed_at', midnight.toISOString());
  if (error) throw error;
  const rows = (data ?? []) as { fare_cents: number }[];
  return { rides: rows.length, earnedCents: rows.reduce((sum, r) => sum + r.fare_cents, 0) };
}
