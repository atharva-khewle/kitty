import { useLocalSearchParams } from 'expo-router'
import { Screen, Title } from '../../components/ui'
import { JoinClub } from '../../features/club/join-club'

// Deep link: kitty://join/<code>. Looks the invite up (public), shows the club's rules and lets the
// member connect and request to join.
export default function JoinScreen() {
  const { code } = useLocalSearchParams<{ code: string }>()
  return (
    <Screen>
      <Title sub="You were invited to a Kitty club.">Join a club</Title>
      <JoinClub initialCode={code ? String(code) : undefined} />
    </Screen>
  )
}
