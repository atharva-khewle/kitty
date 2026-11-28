import { useQuery } from '@tanstack/react-query'
import { createContext, ReactNode, useContext, useMemo } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { fetchAppConfig } from '../../kitty/api'
import { API_URL, SUPABASE_ANON_KEY, SUPABASE_URL } from '../../kitty/config'
import { setKittyProgramId } from '../../kitty/program'
import type { AppConfig } from '../../kitty/types'

// The web app advertises the program id, chain mode (live | simulated) and optional Supabase
// credentials at GET /api/config, so the phone needs no manual program-id / key configuration.
// EXPO_PUBLIC_KITTY_PROGRAM_ID and EXPO_PUBLIC_SUPABASE_* still override it. The app renders only
// after the first attempt settles (success or failure), so everything below sees the final values.

interface ConfigValue {
  config: AppConfig | null
  /** Is the web relayer sending real on-chain transactions? false = "simulated" mirror. */
  chainLive: boolean
  supabase: { url: string; anonKey: string } | null
  error: Error | null
}

const ConfigContext = createContext<ConfigValue>({ config: null, chainLive: false, supabase: null, error: null })

export function ConfigProvider({ children }: { children: ReactNode }) {
  const query = useQuery({
    queryKey: ['app-config'],
    queryFn: fetchAppConfig,
    retry: 1,
    retryDelay: 1500,
    refetchInterval: 60_000,
  })
  const config = query.data ?? null
  setKittyProgramId(config?.programId) // module-level, idempotent

  const value = useMemo<ConfigValue>(
    () => ({
      config,
      chainLive: config?.chain === 'live',
      supabase:
        SUPABASE_URL && SUPABASE_ANON_KEY
          ? { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY }
          : (config?.supabase ?? null),
      error: query.error as Error | null,
    }),
    [config, query.error],
  )

  if (query.isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50 px-8 dark:bg-black">
        <Text className="text-5xl">🐱</Text>
        <ActivityIndicator size="large" color="#d4af37" style={{ marginTop: 16 }} />
        <Text className="mt-4 text-center text-sm text-gray-500 dark:text-gray-400">Connecting to {API_URL}...</Text>
      </View>
    )
  }
  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>
}

export function useKittyConfig() {
  return useContext(ConfigContext)
}
