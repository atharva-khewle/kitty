import * as SecureStore from 'expo-secure-store'
import type { KeyValueStore } from '../../kitty/session-store'

/** Android Keystore-backed storage (expo-secure-store) for the API session token. */
export const secureSessionStore: KeyValueStore = {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItem: (key) => SecureStore.deleteItemAsync(key),
}
