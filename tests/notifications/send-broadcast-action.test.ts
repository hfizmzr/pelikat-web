// Covers: UC17 / FR-32 — sendEventBroadcast server action

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = {
  requireAuth: vi.fn(),
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
}

vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: (...args: unknown[]) => mocks.requireAuth(...args),
}))

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mocks.revalidatePath(...args),
}))

const { sendEventBroadcast } = await import('@/lib/actions/notifications')

const VALID_EVENT_ID = '11111111-2222-3333-4444-555555555555'
const UPPER_EVENT_ID = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'

describe('sendEventBroadcast (UC17 / FR-32)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireAuth.mockResolvedValue({ supabase: { rpc: mocks.rpc } })
    mocks.rpc.mockResolvedValue({ data: [{ recipient_count: 12 }], error: null })
  })

  it('rejects invalid event UUIDs without calling requireAuth, RPC, or revalidatePath', async () => {
    const badIds = ['', 'not-a-uuid', '12345', '11111111222233334444555555555555', '11111111-2222-3333-4444-55555555555z']

    for (const eventId of badIds) {
      const result = await sendEventBroadcast({
        eventId,
        subject: 'Schedule update',
        body: 'Start time moved to 07:00.',
        sendEmail: true,
        sendPush: false,
      })
      expect(result).toEqual({ ok: false, error: 'Invalid event' })
    }

    expect(mocks.requireAuth).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it('accepts uppercase UUIDs and forwards exact RPC arguments', async () => {
    const result = await sendEventBroadcast({
      eventId: UPPER_EVENT_ID,
      subject: 'Weather advisory',
      body: 'Expect light rain near KM 5.',
      sendEmail: true,
      sendPush: true,
    })

    expect(result).toEqual({ ok: true, recipients: 12 })
    expect(mocks.requireAuth).toHaveBeenCalledTimes(1)
    expect(mocks.rpc).toHaveBeenCalledWith('send_event_broadcast', {
      p_event_id: UPPER_EVENT_ID,
      p_subject: 'Weather advisory',
      p_body: 'Expect light rain near KM 5.',
      p_send_email: true,
      p_send_push: true,
    })
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/organizer/events/${UPPER_EVENT_ID}/messages`)
  })

  it('parses array RPC response and revalidates the messages route', async () => {
    mocks.rpc.mockResolvedValue({ data: [{ recipient_count: 42 }], error: null })

    const result = await sendEventBroadcast({
      eventId: VALID_EVENT_ID,
      subject: 'Kit pickup',
      body: 'Hall B opens at 10:00.',
      sendEmail: false,
      sendPush: true,
    })

    expect(result).toEqual({ ok: true, recipients: 42 })
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/organizer/events/${VALID_EVENT_ID}/messages`)
  })

  it('parses object RPC response and coerces numeric strings', async () => {
    mocks.rpc.mockResolvedValue({ data: { recipient_count: '7' }, error: null })

    const result = await sendEventBroadcast({
      eventId: VALID_EVENT_ID,
      subject: 'Reminder',
      body: 'Bring your digital BIB.',
      sendEmail: true,
      sendPush: false,
    })

    expect(result).toEqual({ ok: true, recipients: 7 })
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(1)
  })

  it('defaults recipient count to 0 when RPC data is empty, null, or lacks recipient_count', async () => {
    for (const data of [[], null, undefined, [{}], {}]) {
      mocks.rpc.mockResolvedValueOnce({ data, error: null })
      const result = await sendEventBroadcast({
        eventId: VALID_EVENT_ID,
        subject: 'Notice',
        body: 'No recipients matched.',
        sendEmail: true,
        sendPush: false,
      })
      expect(result).toEqual({ ok: true, recipients: 0 })
    }
  })

  it('returns the RPC error message and skips revalidatePath on failure', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'Please wait 1 minute between broadcasts' } })

    const result = await sendEventBroadcast({
      eventId: VALID_EVENT_ID,
      subject: 'Spam test',
      body: 'Too soon.',
      sendEmail: true,
      sendPush: true,
    })

    expect(result).toEqual({ ok: false, error: 'Please wait 1 minute between broadcasts' })
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it('propagates requireAuth rejection for unauthenticated callers', async () => {
    mocks.requireAuth.mockRejectedValue(new Error('Unauthorized'))

    await expect(
      sendEventBroadcast({
        eventId: VALID_EVENT_ID,
        subject: 'Hello',
        body: 'World',
        sendEmail: true,
        sendPush: false,
      }),
    ).rejects.toThrow('Unauthorized')

    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })
})
