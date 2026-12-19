// The group's new-member guide, readable without signing in so it can be shared before someone joins.
// Returns only the group's name and guide text.
import { createServerFn } from '@tanstack/react-start'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const publicGuide = createServerFn({ method: 'GET' })
  .validator((groupId: unknown) => {
    if (typeof groupId !== 'string' || !UUID.test(groupId)) throw new Error('NOT_FOUND')
    return groupId
  })
  .handler(async ({ data }) => {
    const { one } = await import('./db.server')
    const g = await one<{ name: string; guide: string | null }>('SELECT name, guide FROM savings_group WHERE group_id = ?', data)
    if (!g) throw new Error('NOT_FOUND')
    return { name: g.name, guide: g.guide }
  })
