import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { Button, ErrorText, Muted } from '../../components/ui'
import { appealClaim } from '../../kitty/api'
import { APPEAL_NOTE_MAX, appealNoteProblem, canAppeal, cleanAppealNote } from '../../kitty/appeal'
import { describeKittyError } from '../../kitty/program'
import type { ClaimView } from '../../kitty/types'
import { useSession } from '../session/session-provider'

/**
 * "Appeal this flag" for the member's own flagged claim: one short note to the approvers, who still decide.
 * Once sent (or when the claim already has an appeal) it shows the note instead.
 */
export function AppealBox({ claim, wallet }: { claim: ClaimView; wallet: string | null | undefined }) {
  const { getAuth } = useSession()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [sent, setSent] = useState<string | null>(null)
  const problem = note ? appealNoteProblem(note) : null

  const send = useMutation({
    mutationFn: async () => {
      const bad = appealNoteProblem(note)
      if (bad) throw new Error(bad)
      const text = cleanAppealNote(note)
      await appealClaim(await getAuth(), claim.id, text)
      return text
    },
    onSuccess: async (text) => {
      setSent(text)
      setOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['club'] })
    },
  })

  const mine = !!wallet && claim.memberWallet === wallet
  const appealText = claim.appeal?.note ?? sent
  if (appealText && mine) {
    return (
      <View className="mt-3 rounded-xl bg-amber-50 p-3 dark:bg-amber-950">
        <Text className="text-xs font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">
          Your appeal
        </Text>
        <Text className="mt-1 text-sm text-gray-900 dark:text-white">{appealText}</Text>
        <Muted>Sent to the approvers. They decide.</Muted>
      </View>
    )
  }
  if (!canAppeal(claim, wallet)) return null

  if (!open) {
    return (
      <View className="mt-3">
        <Button label="Appeal this flag" variant="secondary" small onPress={() => setOpen(true)} />
      </View>
    )
  }
  return (
    <View className="mt-3">
      <Text className="mb-1.5 text-sm font-semibold text-gray-700 dark:text-gray-300">Appeal this flag</Text>
      <TextInput
        value={note}
        onChangeText={setNote}
        multiline
        numberOfLines={3}
        maxLength={APPEAL_NOTE_MAX + 40}
        placeholder="Why is this receipt fine? One short note for the approvers."
        placeholderTextColor="#9ca3af"
        accessibilityLabel="Appeal note"
        textAlignVertical="top"
        className="min-h-20 rounded-xl border border-gray-300 bg-white px-4 py-3 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
      />
      <Text
        className={`mt-1 text-xs ${problem ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
      >
        {problem ?? `${cleanAppealNote(note).length}/${APPEAL_NOTE_MAX}. You can appeal once.`}
      </Text>
      {send.error ? <ErrorText>{send.error.message || describeKittyError(send.error)}</ErrorText> : null}
      <View className="mt-3 flex-row gap-3">
        <View className="flex-1">
          <Button label="Cancel" variant="secondary" small onPress={() => setOpen(false)} />
        </View>
        <View style={{ flex: 2 }}>
          <Button
            label="Send appeal"
            small
            loading={send.isPending}
            disabled={!note.trim() || !!problem}
            onPress={() => send.mutate()}
          />
        </View>
      </View>
    </View>
  )
}
