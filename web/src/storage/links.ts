import { dueSettings, forgetDueSettings, guestDueScope } from '../finance/due-alerts'
import { dropGuestTransfers, guestTransfers } from '../sync/cloud'
import { disableBackup, schedule } from './schedule'

/** What this device keeps for one guest space outside its database. It is tied to the ID of the space. */
export type GuestLinks = { backup: boolean; dues: boolean; transfer: boolean }

export async function guestLinks(space: string): Promise<GuestLinks> {
  const [backup, dues, transfers] = await Promise.all([schedule(), dueSettings(guestDueScope(space)), guestTransfers(space)])
  return { backup: backup?.space === space, dues: !!dues, transfer: transfers.length > 0 }
}

/** Removes them after the space is gone. The app lock, the cloud account and its saved copy stay. */
export async function releaseGuest(space: string) {
  if ((await schedule())?.space === space) await disableBackup()
  await forgetDueSettings(guestDueScope(space))
  await dropGuestTransfers(space)
}
