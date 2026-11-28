import AsyncStorage from '@react-native-async-storage/async-storage'
import * as LocalAuthentication from 'expo-local-authentication'
import { useCallback, useEffect, useState } from 'react'
import { parseAskSetting, runApprovalGate, SECURITY_LEVEL_NONE, type GateDeps } from '../../kitty/approval-auth'

// "Ask for fingerprint before approving": the setting (AsyncStorage, like the app's other settings) and the real device
// calls behind the pure gate in src/kitty/approval-auth.ts.

const KEY = 'kitty.settings.askFingerprint'

export async function readAskFingerprint(): Promise<boolean> {
  return parseAskSetting(await AsyncStorage.getItem(KEY).catch(() => null))
}

export async function writeAskFingerprint(on: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY, on ? '1' : '0').catch(() => {})
}

async function enrolledLevel(): Promise<number> {
  return (await LocalAuthentication.getEnrolledLevelAsync()) as number
}

const deviceDeps: GateDeps = {
  isEnabled: readAskFingerprint,
  getEnrolledLevel: enrolledLevel,
  authenticate: async (promptMessage) => {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      // the screen lock (PIN / pattern) is accepted when the fingerprint is not recognised
      disableDeviceFallback: false,
    })
    return r.success ? { success: true } : { success: false, error: r.error }
  },
}

/** Call before the wallet is opened to sign approve_claim / reject_claim. Throws DeviceAuthError when it must not open. */
export function requireDeviceAuth(action: 'approve' | 'reject') {
  return runApprovalGate(
    deviceDeps,
    action === 'approve' ? 'Confirm it is you to approve this claim' : 'Confirm it is you to reject this claim',
  )
}

/** The Activity toggle: the stored choice plus whether the phone has any screen lock to ask for. */
export function useAskFingerprint() {
  const [on, setOn] = useState<boolean | null>(null)
  const [hasLock, setHasLock] = useState<boolean | null>(null)
  useEffect(() => {
    readAskFingerprint().then(setOn)
    enrolledLevel()
      .then((l) => setHasLock(l > SECURITY_LEVEL_NONE))
      .catch(() => setHasLock(null))
  }, [])
  const set = useCallback((next: boolean) => {
    setOn(next)
    void writeAskFingerprint(next)
  }, [])
  return { on, hasLock, set }
}
