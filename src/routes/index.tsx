import { createFileRoute } from '@tanstack/react-router'
import { useUserId } from '../authClient'
import Groups from '../pages/Groups'

export const Route = createFileRoute('/')({ component: () => <Groups userId={useUserId()} /> })
