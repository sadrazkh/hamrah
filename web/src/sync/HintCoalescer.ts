type Durable = { epoch: string; revision: string }
type Scope = Durable & { generation: number; workspaceId: string }
type Pull = Scope & { pullId: number }

type State = {
  scope: Readonly<Scope>
  nextPullId: number
  inFlight: number | null
  recover: boolean
  hintedRevision: string | null
}

type ActiveEvent =
  | { type: 'hint'; generation: number; workspaceId: string; epoch: string; revision: string }
  | { type: 'reconnected'; generation: number }
  | { type: 'completed'; generation: number; pullId: number; durable?: Durable }

type Event = ActiveEvent | { type: 'logout' }

function counter(value: string) {
  return typeof value === 'string' && /^(?:0|[1-9][0-9]{0,18})$(?![\s\S])/.test(value) &&
    BigInt(value) <= 9223372036854775807n
}

function newer(candidate: string, known: string) {
  return BigInt(candidate) > BigInt(known)
}

/** The caller assigns a new generation for every subscription, including account switches. */
export function startHintCoalescer(scope: Scope): State {
  if (!scope.epoch || !counter(scope.revision)) throw Error('sync.cursor_invalid')
  return { scope: { ...scope }, nextPullId: 1, inFlight: null, recover: false, hintedRevision: null }
}

// Both the subscription generation and the pull ID fence late completions.
export function coalesceHint(state: State, event: ActiveEvent): State
export function coalesceHint(state: State | null, event: Event): State | null
export function coalesceHint(state: State | null, event: Event): State | null {
  if (event.type === 'logout') return null
  if (!state || event.generation !== state.scope.generation) return state

  if (event.type === 'reconnected') return { ...state, recover: true }

  if (event.type === 'hint') {
    if (event.workspaceId !== state.scope.workspaceId || !event.epoch || !counter(event.revision)) return state
    if (event.epoch !== state.scope.epoch) return { ...state, recover: true }
    if (!newer(event.revision, state.hintedRevision ?? state.scope.revision)) return state
    return { ...state, hintedRevision: event.revision }
  }

  if (event.pullId !== state.inFlight) return state
  const { durable } = event
  if (!durable?.epoch || !counter(durable.revision) ||
      (state.scope.epoch === durable.epoch && newer(state.scope.revision, durable.revision))) {
    return { ...state, inFlight: null }
  }
  const stillPending = state.scope.epoch === durable.epoch &&
    state.hintedRevision !== null && newer(state.hintedRevision, durable.revision)
  return {
    ...state,
    inFlight: null,
    scope: { ...state.scope, epoch: durable.epoch, revision: durable.revision },
    hintedRevision: stillPending ? state.hintedRevision : null,
  }
}

/** Return a request from the caller-confirmed durable position. Never emit an acknowledgment. */
export function takePull(state: State): [State, Pull | null]
export function takePull(state: State | null): [State | null, Pull | null]
export function takePull(state: State | null): [State | null, Pull | null] {
  if (!state || state.inFlight !== null || (!state.recover && state.hintedRevision === null)) {
    return [state, null]
  }
  const pullId = state.nextPullId
  return [
    { ...state, inFlight: pullId, nextPullId: pullId + 1, recover: false, hintedRevision: null },
    { ...state.scope, pullId },
  ]
}
