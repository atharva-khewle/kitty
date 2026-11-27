import { Muted, Screen, Title } from '../components/ui'
import { JoinClub } from '../features/club/join-club'

// Step 2: pick the club. An invite code (or a kitty://join/CODE link) lets you request membership;
// a club id just opens the club.
export default function ClubScreen() {
  return (
    <Screen>
      <Title sub="Your club's treasurer shares an invite code or a kitty://join link.">Join a club</Title>
      <JoinClub />
      <Muted>Tip: tapping a kitty://join/CODE link opens this app and fills this in for you.</Muted>
    </Screen>
  )
}
