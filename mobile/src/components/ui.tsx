import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type TextInputProps,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

// Small design system for Kitty, built on Uniwind (Tailwind classes) like the template.

export function Screen({
  children,
  refreshControl,
  padTop = true,
  scrollRef,
}: {
  children: ReactNode
  refreshControl?: React.ReactElement<any>
  padTop?: boolean
  scrollRef?: Ref<ScrollViewInstance>
}) {
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      ref={scrollRef}
      className="flex-1 bg-gray-50 dark:bg-black"
      contentContainerClassName="px-4"
      contentContainerStyle={{ paddingTop: padTop ? insets.top + 16 : 12, paddingBottom: insets.bottom + 32 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  )
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <View className="mb-4">
      <Text className="text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">{children}</Text>
      {sub ? <Text className="mt-1 text-sm text-gray-500 dark:text-gray-400">{sub}</Text> : null}
    </View>
  )
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Text className="mb-2 mt-5 text-xs font-bold uppercase tracking-widest text-gray-500 dark:text-gray-400">
      {children}
    </Text>
  )
}

export function Card({
  children,
  tone = 'default',
  onLayout,
  highlight,
}: {
  children: ReactNode
  tone?: 'default' | 'warn' | 'good' | 'bad'
  onLayout?: (e: LayoutChangeEvent) => void
  /** Pulses an amber ring around the card (e.g. the claim a notification pointed at), then fades it out. */
  highlight?: { nonce: number; onDone: () => void } | null
}) {
  const border =
    tone === 'warn'
      ? 'border-amber-300 dark:border-amber-700'
      : tone === 'good'
        ? 'border-emerald-300 dark:border-emerald-700'
        : tone === 'bad'
          ? 'border-red-300 dark:border-red-800'
          : 'border-gray-200 dark:border-gray-800'
  return (
    <View onLayout={onLayout} className={`mb-3 rounded-2xl border bg-white p-4 dark:bg-gray-900 ${border}`}>
      {children}
      {highlight ? <HighlightRing key={highlight.nonce} onDone={highlight.onDone} /> : null}
    </View>
  )
}

/** Amber ring over a card: fades in, pulses three times, holds, then fades out and calls onDone. */
function HighlightRing({ onDone }: { onDone: () => void }) {
  const [opacity] = useState(() => new Animated.Value(0))
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  useEffect(() => {
    const pulse = Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      ...[0, 1, 2].flatMap(() => [
        Animated.timing(opacity, { toValue: 0.35, duration: 450, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 450, useNativeDriver: true }),
      ]),
      Animated.delay(5000),
      Animated.timing(opacity, { toValue: 0, duration: 800, useNativeDriver: true }),
    ])
    pulse.start(({ finished }) => {
      if (finished) done.current()
    })
    return () => pulse.stop()
  }, [opacity])
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { opacity, borderWidth: 3, borderColor: '#d4af37', borderRadius: 16, backgroundColor: 'rgba(212,175,55,0.10)' },
      ]}
    />
  )
}

/**
 * Pull-to-refresh state that is true only while the USER's pull is running. (`isRefetching` of a polling query is
 * also true during every background poll, which would make the spinner flash every few seconds.)
 */
export function useManualRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false)
  const run = useRef(refetch)
  useEffect(() => {
    run.current = refetch
  })
  const onRefresh = useCallback(() => {
    setRefreshing(true)
    void Promise.resolve()
      .then(() => run.current())
      .catch(() => undefined)
      .finally(() => setRefreshing(false))
  }, [])
  return { refreshing, onRefresh }
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  small,
}: {
  label: string
  onPress: () => void
  variant?: ButtonVariant
  disabled?: boolean
  loading?: boolean
  small?: boolean
}) {
  const bg =
    variant === 'primary'
      ? 'bg-amber-500 active:bg-amber-600'
      : variant === 'danger'
        ? 'bg-red-600 active:bg-red-700'
        : variant === 'secondary'
          ? 'bg-gray-200 active:bg-gray-300 dark:bg-gray-800 dark:active:bg-gray-700'
          : 'bg-transparent'
  // Gold buttons carry black text (white on gold is too faint); red ones stay white.
  const fg =
    variant === 'primary'
      ? 'text-gray-950'
      : variant === 'danger'
        ? 'text-white'
        : variant === 'secondary'
          ? 'text-gray-900 dark:text-white'
          : 'text-amber-600 dark:text-amber-400'
  const off = disabled || loading
  return (
    <Pressable
      accessibilityRole="button"
      disabled={off}
      onPress={onPress}
      className={`flex-row items-center justify-center rounded-xl ${small ? 'px-3 py-2' : 'px-4 py-3.5'} ${bg} ${off ? 'opacity-50' : ''}`}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? '#0a0a0b' : variant === 'danger' ? '#fff' : '#b8912c'} />
      ) : null}
      {/* One line, always (screens give the button enough room, see the Approvals row). */}
      <Text
        numberOfLines={1}
        className={`${loading ? 'ml-2' : ''} shrink ${small ? 'text-sm' : 'text-base'} font-bold ${fg}`}
      >
        {label}
      </Text>
    </Pressable>
  )
}

type Tone = 'green' | 'amber' | 'red' | 'blue' | 'gray'

export function Badge({ label, tone = 'gray' }: { label: string; tone?: Tone }) {
  const cls: Record<Tone, string> = {
    green: 'bg-emerald-100 dark:bg-emerald-900',
    amber: 'bg-amber-100 dark:bg-amber-900',
    red: 'bg-red-100 dark:bg-red-900',
    blue: 'bg-sky-100 dark:bg-sky-900',
    gray: 'bg-gray-200 dark:bg-gray-800',
  }
  const txt: Record<Tone, string> = {
    green: 'text-emerald-800 dark:text-emerald-200',
    amber: 'text-amber-800 dark:text-amber-200',
    red: 'text-red-800 dark:text-red-200',
    blue: 'text-sky-800 dark:text-sky-200',
    gray: 'text-gray-700 dark:text-gray-300',
  }
  // The pill sizes itself to the text and must never wrap: on Android the measured width can come out a pixel
  // narrower than the drawn text, which dropped the last word ("You are an"). Two trailing figure spaces add
  // invisible slack to both the measured and the laid-out width, and the simple break strategy avoids the
  // high-quality balancer re-breaking a line that already fits.
  return (
    <View className={`shrink-0 self-start rounded-full py-1 pl-3 pr-2 ${cls[tone]}`}>
      <Text numberOfLines={1} textBreakStrategy="simple" className={`text-xs font-bold ${txt[tone]}`}>
        {label}
        {'\u2007\u2007'}
      </Text>
    </View>
  )
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      className={`mb-2 mr-2 rounded-full border px-4 py-2 ${
        selected ? 'border-amber-500 bg-amber-500' : 'border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-900'
      }`}
    >
      <Text className={`text-sm font-semibold ${selected ? 'text-white' : 'text-gray-800 dark:text-gray-200'}`}>
        {label}
      </Text>
    </Pressable>
  )
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View className="mb-4">
      <Text className="mb-1.5 text-sm font-semibold text-gray-700 dark:text-gray-300">{label}</Text>
      <TextInput
        placeholderTextColor="#9ca3af"
        className="rounded-xl border border-gray-300 bg-white px-4 py-3 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
        {...props}
      />
      {hint ? <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</Text> : null}
    </View>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null
  return <Text className="my-2 text-sm text-red-600 dark:text-red-400">{children}</Text>
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text className="text-sm text-gray-500 dark:text-gray-400">{children}</Text>
}
