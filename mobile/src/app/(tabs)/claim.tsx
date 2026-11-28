import { CameraView, useCameraPermissions } from 'expo-camera'
import * as ImagePicker from 'expo-image-picker'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Image, type ScrollViewInstance, Text, View } from 'react-native'
import { Button, Card, Chip, ErrorText, Field, Muted, Screen, SectionLabel, Title } from '../../components/ui'
import { VerdictCard } from '../../components/verdict-card'
import { AppealBox } from '../../features/claims/appeal-box'
import { ClaimQueueBanner } from '../../features/claims/claim-queue-banner'
import { useClaimQueue } from '../../features/claims/claim-queue-provider'
import { useClub } from '../../features/club/club-provider'
import { useKittyConfig } from '../../features/config/config-provider'
import { useClubRole } from '../../features/club/use-club-query'
import { useSession } from '../../features/session/session-provider'
import { requestUploadUrl, submitClaim, uploadReceipt, type SubmitClaimResult } from '../../kitty/api'
import { formatUsdc, parseUsdc } from '../../kitty/format'
import { describeKittyError } from '../../kitty/program'
import { classifyFailure, type ClaimSendError, type FilingStage } from '../../kitty/send-errors'

type Photo = { uri: string; mime: string; name?: string }
type Phase = 'idle' | 'working' | 'done'
type StepRow = { id: string; label: string; status: 'running' | 'done' | 'failed'; detail?: string }

// Server pipeline step keys (agent) -> what the member reads.
const STEP_LABELS: Record<string, string> = {
  ingest: 'Reading the receipt file',
  extract: 'Extracting vendor, date and total',
  validate: 'Validating the numbers',
  fx: 'Converting currency',
  checks: "Checking duplicates and your club's rules",
  decide: 'Making the decision',
  hash: 'Sealing the verdict',
  chain: 'Recording on-chain',
  'chain (simulated)': 'Recording (simulated, no chain)',
}

/** The file name the AI pipeline sees (the picked file's own name when the picker knows it, like the web upload). */
function safeFilename(name: string | undefined, fallback: string): string {
  const clean = (name ?? '').replace(/[^A-Za-z0-9._ -]/g, '_').slice(-80)
  return clean && /[A-Za-z0-9]/.test(clean) ? clean : fallback
}

export default function ClaimScreen() {
  const { club, clubQuery, wallet } = useClubRole()
  const router = useRouter()
  const { setClubRef } = useClub()
  const { sessionToken, getAuth } = useSession()
  const { supabase } = useKittyConfig()
  const { queue } = useClaimQueue()
  const scrollRef = useRef<ScrollViewInstance>(null)
  const [permission, requestPermission] = useCameraPermissions()
  const cameraRef = useRef<CameraView>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, []),
  )

  const [photo, setPhoto] = useState<Photo | null>(null)
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [steps, setSteps] = useState<StepRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SubmitClaimResult | null>(null)

  const budgets = club?.budgets ?? []
  const selected = budgets.find((b) => b.categoryId === (categoryId ?? budgets[0]?.categoryId))
  const effectiveCategory = selected?.categoryId ?? null
  const amountMinor = parseUsdc(amount)
  const remaining = selected ? selected.capMinor - selected.spentMinor : null
  const busy = phase === 'working'
  const canSubmit = !!photo && !!club && effectiveCategory !== null && amountMinor !== null && !!wallet && !busy

  // The claim as the club view now shows it (status / tx links keep updating), enriched with the
  // verdict summary that only the submit response carries.
  const shown = useMemo(() => {
    if (!result) return null
    const fromClub = club?.claims.find((c) => c.id === result.claimId)
    const base = fromClub ?? result.claim
    if (!base) return null
    return base.verdict && !base.verdict.summary && result.summary
      ? { ...base, verdict: { ...base.verdict, summary: result.summary } }
      : base
  }, [club, result])

  function upsertStep(id: string, label: string, status: StepRow['status'], detail?: string) {
    setSteps((prev) => {
      const next = [...prev]
      const i = next.findIndex((s) => s.id === id)
      const row = { id, label, status, detail }
      if (i >= 0) next[i] = row
      else next.push(row)
      return next
    })
  }

  async function snap() {
    try {
      const pic = await cameraRef.current?.takePictureAsync({ quality: 0.6, exif: false })
      if (pic) setPhoto({ uri: pic.uri, mime: pic.format === 'png' ? 'image/png' : 'image/jpeg' })
    } catch (e) {
      setError(describeKittyError(e))
    }
  }

  /**
   * Gallery = the Android photo picker (privacy-friendly, but it hides file names). Files = the system file browser
   * (`legacy`): reaches receipts saved outside the photo library and keeps the real file name.
   */
  async function pickPhoto(legacy: boolean) {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, legacy })
    if (res.canceled || !res.assets[0]) return
    const a = res.assets[0]
    setPhoto({
      uri: a.uri,
      mime: a.mimeType?.startsWith('image/') ? a.mimeType : 'image/jpeg',
      name: legacy ? (a.fileName ?? undefined) : undefined,
    })
  }

  async function submit() {
    if (!photo || !club || effectiveCategory === null || amountMinor === null) return
    setError(null)
    setResult(null)
    setSteps([])
    setPhase('working')
    const ext = photo.mime === 'image/png' ? 'png' : 'jpg'
    const filename = safeFilename(photo.name, `receipt.${ext}`)
    // Where a failure happened decides what it means (see send-errors.ts): before the claim request left the phone the
    // claim can simply wait in the offline queue; once it went out without an answer it must not be resent blindly.
    let stage: FilingStage = 'auth'
    let postStartedAt: number | undefined
    try {
      // 1. Wallet sign-in. With a live session this is instant; otherwise the wallet opens once (MWA signMessages).
      upsertStep('auth', sessionToken ? 'Signed in with your wallet' : 'Approve sign-in in your wallet', 'running')
      const auth = await getAuth()
      upsertStep('auth', 'Signed in with your wallet', 'done')
      stage = 'upload'

      // 2. Receipt photo: PUT to the API, which stores it in the private bucket (the phone only needs the API host).
      upsertStep('upload', 'Uploading the receipt photo', 'running')
      const target = await requestUploadUrl(auth, { clubId: club.id, contentType: photo.mime })
      await uploadReceipt(target, photo.uri, photo.mime, supabase?.anonKey)
      upsertStep('upload', 'Receipt uploaded', 'done')
      stage = 'claim'

      // 3. File the claim: the server streams the AI pipeline, then returns the verdict.
      const res = await submitClaim(
        auth,
        {
          clubId: club.id,
          amountMinor: Number(amountMinor),
          categoryId: effectiveCategory,
          note: note.trim(),
          filePath: target.path,
          filename,
          mimeType: photo.mime,
        },
        {
          onStep: (s) => upsertStep(`srv-${s.key}`, STEP_LABELS[s.key] ?? s.key, s.status, s.detail),
          onBeforePost: () => {
            postStartedAt = Date.now()
          },
        },
      )
      setResult(res)
      setPhase('done')
      void clubQuery.refetch()
    } catch (e) {
      const message = describeKittyError(e)
      const kind = classifyFailure(e, stage)
      if ((kind === 'not-sent' || kind === 'unconfirmed') && wallet) {
        // Keep the claim on the phone (photo copied to the document directory) instead of losing it.
        try {
          await queue.enqueue(
            {
              wallet,
              clubId: club.id,
              amountMinor: Number(amountMinor),
              categoryId: effectiveCategory,
              note: note.trim(),
              filename,
              mimeType: photo.mime,
              photoUri: photo.uri,
            },
            kind === 'unconfirmed'
              ? {
                  status: 'unconfirmed',
                  error: message,
                  sentAt: postStartedAt ?? Date.now(),
                  claimId: (e as ClaimSendError).claimId,
                }
              : { status: 'queued', error: message },
          )
          reset()
          // Back to the top, where the banner is. After the re-render: the form just got shorter.
          setTimeout(() => scrollRef.current?.scrollTo({ y: 0, animated: true }), 150)
          return
        } catch {
          // The photo could not be saved either: fall back to the usual error with "Try again".
        }
      }
      // The photo, category, amount and note stay as they are, so "Try again" is one tap.
      setSteps((prev) => prev.map((s) => (s.status === 'running' ? { ...s, status: 'failed' } : s)))
      setError(message)
      setPhase('idle')
    }
  }

  function reset() {
    setPhoto(null)
    setAmount('')
    setNote('')
    setResult(null)
    setSteps([])
    setError(null)
    setPhase('idle')
  }

  // ------------------------------------------------------------------------------------------
  // The offline queue is shown in every state: a claim waiting to send must be visible even when the club cannot be loaded
  // (e.g. the app was restarted while the API is unreachable).
  if (clubQuery.isLoading && !club) {
    return (
      <Screen>
        <ClaimQueueBanner />
        <ActivityIndicator color="#d4af37" />
      </Screen>
    )
  }
  if (clubQuery.isError && !club) {
    return (
      <Screen>
        <Title>Claim</Title>
        <ClaimQueueBanner />
        <Card tone="bad">
          <Text className="font-bold text-gray-900 dark:text-white">Cannot load the club</Text>
          <ErrorText>{(clubQuery.error as Error | null)?.message}</ErrorText>
          <Button label="Retry" onPress={() => void clubQuery.refetch()} />
          <View className="mt-2">
            <Button
              label="Choose another club"
              variant="secondary"
              onPress={() => {
                setClubRef(null)
                router.replace('/club')
              }}
            />
          </View>
        </Card>
      </Screen>
    )
  }
  if (!club) return null

  return (
    <Screen scrollRef={scrollRef}>
      <Title sub={club.name}>File a claim</Title>

      {sessionToken && club.viewerRole === 'none' ? (
        <Card tone="warn">
          <Text className="font-semibold text-gray-900 dark:text-white">You are not a member of this club yet</Text>
          <Muted>
            Join with the club&apos;s invite link (kitty://join/CODE) and wait for the admin to approve you. You can
            still look around.
          </Muted>
        </Card>
      ) : null}

      <ClaimQueueBanner />

      {phase === 'done' && result ? (
        <>
          {shown ? (
            <VerdictCard
              claim={shown}
              categoryName={budgets.find((b) => b.categoryId === shown.categoryId)?.name}
              extractorMock={result.extractorMock}
            />
          ) : null}
          {shown && (shown.status === 'AgentFlagged' || shown.appeal) ? (
            <Card>
              {!shown.appeal ? (
                <Muted>The AI flagged this one. Think it is fine? Appeal once with a short note.</Muted>
              ) : null}
              <AppealBox claim={shown} wallet={wallet} />
            </Card>
          ) : null}
          <Card tone={result.outcome === 'paid' ? 'good' : result.outcome === 'rejected_duplicate' ? 'bad' : 'default'}>
            <Text className="text-base font-bold text-gray-900 dark:text-white">
              {result.outcome === 'paid'
                ? 'Paid automatically'
                : result.outcome === 'rejected_duplicate'
                  ? 'Rejected: this receipt was already filed'
                  : `Waiting for approvers (${result.threshold || 1} signature${result.threshold === 1 ? '' : 's'} needed)`}
            </Text>
            <Muted>
              {result.outcome === 'awaiting_approvals'
                ? 'Approvers were notified. Watch the Activity tab for the payout.'
                : result.outcome === 'paid'
                  ? 'The AI approved it and it was within the auto-pay limit.'
                  : 'Duplicate receipts are blocked on-chain across all clubs.'}
            </Muted>
          </Card>
          <Button label="File another claim" variant="secondary" onPress={reset} />
        </>
      ) : (
        <>
          {/* 1. Receipt photo */}
          {photo ? (
            <View>
              <Image
                source={{ uri: photo.uri }}
                style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 16 }}
                resizeMode="cover"
              />
              <View className="mt-3">
                <Button label="Retake" variant="secondary" small disabled={busy} onPress={() => setPhoto(null)} />
              </View>
            </View>
          ) : !permission ? (
            <ActivityIndicator color="#d4af37" />
          ) : !permission.granted ? (
            <Card>
              <Text className="mb-1 text-base font-bold text-gray-900 dark:text-white">Camera access</Text>
              <Muted>Kitty needs the camera to photograph the paper receipt.</Muted>
              <View className="mt-3">
                <Button label="Allow camera" onPress={() => void requestPermission()} />
              </View>
            </Card>
          ) : focused ? (
            <View
              style={{
                width: '100%',
                aspectRatio: 3 / 4,
                borderRadius: 16,
                overflow: 'hidden',
                backgroundColor: '#000',
              }}
            >
              <CameraView
                ref={cameraRef}
                style={{ flex: 1 }}
                facing="back"
                onCameraReady={() => setCameraReady(true)}
              />
              <View pointerEvents="none" className="absolute left-0 right-0 top-3 items-center">
                <Text className="rounded-full bg-black/60 px-3 py-1 text-xs font-semibold text-white">
                  Fit the whole receipt in the frame
                </Text>
              </View>
            </View>
          ) : null}

          {!photo ? (
            <>
              <View className="mt-3 flex-row gap-3">
                <View className="flex-1">
                  <Button
                    label="Snap receipt"
                    disabled={!permission?.granted || !cameraReady}
                    onPress={() => void snap()}
                  />
                </View>
                <View className="flex-1">
                  <Button label="Gallery" variant="secondary" onPress={() => void pickPhoto(false)} />
                </View>
              </View>
              <View className="mt-1">
                <Button label="Browse files instead" variant="ghost" small onPress={() => void pickPhoto(true)} />
              </View>
            </>
          ) : null}

          {/* 2. Details */}
          <SectionLabel>Category</SectionLabel>
          {budgets.length === 0 ? (
            <Muted>This club has no budget categories yet. Ask the admin to set one.</Muted>
          ) : (
            <View className="flex-row flex-wrap">
              {budgets.map((b) => (
                <Chip
                  key={b.categoryId}
                  label={b.name}
                  selected={b.categoryId === effectiveCategory}
                  onPress={() => setCategoryId(b.categoryId)}
                />
              ))}
            </View>
          )}
          {remaining !== null ? <Muted>Left in this budget: {formatUsdc(remaining)} USDC</Muted> : null}

          <SectionLabel>Amount</SectionLabel>
          <Field
            label="Amount to claim (USDC)"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0.00"
            hint="The AI checks this is not more than the receipt total."
          />
          <Field
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            placeholder="What was this for?"
            multiline
          />

          {steps.length > 0 ? (
            <Card>
              {steps.map((s) => (
                <View key={s.id} className="mb-1.5 flex-row items-start">
                  <Text className="w-6 text-base">{s.status === 'done' ? '✓' : s.status === 'failed' ? '✕' : '•'}</Text>
                  <View className="flex-1">
                    <Text
                      className={`text-sm ${s.status === 'running' ? 'font-semibold text-gray-900 dark:text-white' : 'text-gray-600 dark:text-gray-400'}`}
                    >
                      {s.label}
                    </Text>
                    {s.detail ? <Text className="text-xs text-gray-500 dark:text-gray-400">{s.detail}</Text> : null}
                  </View>
                </View>
              ))}
            </Card>
          ) : null}
          {error && !busy && steps.length > 0 ? (
            <Card tone="bad">
              <Text className="text-base font-bold text-red-700 dark:text-red-300">The claim was not filed</Text>
              <ErrorText>{error}</ErrorText>
              <Muted>Your photo and details are kept. Nothing was charged.</Muted>
              <View className="mt-3 flex-row gap-3">
                <View style={{ flex: 2 }}>
                  <Button label="Try again" disabled={!canSubmit} onPress={() => void submit()} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    label="Dismiss"
                    variant="secondary"
                    onPress={() => {
                      setError(null)
                      setSteps([])
                    }}
                  />
                </View>
              </View>
            </Card>
          ) : (
            <>
              <ErrorText>{error}</ErrorText>
              <Button label="Submit claim" loading={busy} disabled={!canSubmit} onPress={() => void submit()} />
            </>
          )}
          <View className="mt-2">
            <Muted>
              Your wallet signs a short message to prove it is you (once per hour). No funds move and nothing is
              charged.
            </Muted>
          </View>
        </>
      )}
    </Screen>
  )
}
