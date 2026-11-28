import * as Clipboard from 'expo-clipboard'
import { openURL } from 'expo-linking'
import { useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useNetwork } from '../features/network/use-network'
import { ellipsify } from '../utils/ellipsify'

// A labeled address with an explorer link and a copy button. Tapping the address shows the FULL address (it wraps
// over several lines instead of being cut) and copies it to the clipboard; tapping it again folds it back.
export function AppAddressLink({ address, label }: { address: string; label: string }) {
  const { getExplorerUrl } = useNetwork()
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  async function copy() {
    try {
      await Clipboard.setStringAsync(address)
      setCopied(true)
    } catch {
      setCopied(false)
      return
    }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2500)
  }

  return (
    <View>
      <View className="flex-row items-center gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label} address, tap to show in full and copy`}
          onPress={() => {
            setExpanded((v) => !v)
            void copy()
          }}
          className="flex-1"
        >
          <Text className="text-gray-600 dark:text-gray-400">
            {label}: {expanded ? '' : ellipsify(address)}
          </Text>
          {expanded ? (
            <Text
              selectable
              style={{ fontFamily: 'monospace' }}
              className="text-sm text-gray-900 dark:text-gray-100"
              testID={`${label.toLowerCase()}-full-address`}
            >
              {address}
            </Text>
          ) : null}
        </Pressable>
        <Pressable onPress={() => void openURL(getExplorerUrl(`address/${address}`))} hitSlop={8}>
          <Text className="w-7 text-center text-base">🌐</Text>
        </Pressable>
        <Pressable onPress={() => void copy()} hitSlop={8}>
          <Text className="w-7 text-center text-base">{copied ? '✅' : '📋'}</Text>
        </Pressable>
      </View>
      {copied ? (
        <Text className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          Copied the full address to the clipboard
        </Text>
      ) : null}
    </View>
  )
}
