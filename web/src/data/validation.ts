export type StreamKind = 'synthetic' | 'research' | 'public'
export type Stage = 'first' | 'more' | 'best'
export type ProgressState = 'waiting' | 'checking' | 'preliminary' | 'closed' | 'delayed' | 'gap' | 'archive'

export interface Progress {
  flightIndex?: string
  northAmerica?: string
  state: ProgressState
  issued: string
  expires?: string
  nextCheck: string | null
  observationsThrough: string | null
  analyzedThrough: string | null
  from?: string
  to?: string
  windows: Partial<Record<Stage, [string, string]>>
  stages: { label: Stage; completed: string }[]
}

export interface Head {
  schema: 'boom.head/1'
  kind: StreamKind
  revision: number
  status: Progress
  snapshot: string
  index: string
}

export interface SurveyDay {
  key: string
  reporting: number
  pressure: number
  first: string
  through: string
  events: number
  booms: number
}

export interface SurveyIndex {
  schema: 'boom.survey/1'
  days: Record<string, SurveyDay>
}

const digest = /^[0-9a-f]{64}$/
const stages: readonly Stage[] = ['first', 'more', 'best']
const states: readonly ProgressState[] = ['waiting', 'checking', 'preliminary', 'closed', 'delayed', 'gap', 'archive']
const surveyBlock = /^\d{4}-\d\d-\d\d(?:T[01][02468]|T2[02])?$/
const maxSurveyEntries = 4096

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validTime(value: unknown): value is string {
  return typeof value === 'string' && value.endsWith('Z') && Number.isFinite(Date.parse(value))
}

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && digest.test(value)
}

function invalid(message: string): never {
  throw Error(message)
}

export function validateHead(value: unknown, expectedKind?: StreamKind): Head {
  if (!record(value)) invalid('Invalid progress report')
  const status = value.status
  if (
    value.schema !== 'boom.head/1' ||
    !['synthetic', 'research', 'public'].includes(value.kind as string) ||
    (expectedKind !== undefined && value.kind !== expectedKind) ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 1 ||
    !validDigest(value.snapshot) ||
    !validDigest(value.index) ||
    !record(status) ||
    !validTime(status.issued) ||
    !states.includes(status.state as ProgressState) ||
    (status.northAmerica !== undefined && !validDigest(status.northAmerica)) ||
    (status.flightIndex !== undefined && !validDigest(status.flightIndex)) ||
    ![status.expires, status.observationsThrough, status.analyzedThrough, status.from, status.to, status.nextCheck].every(
      (entry) => entry === null || entry === undefined || validTime(entry),
    ) ||
    (status.nextCheck !== null &&
      status.nextCheck !== undefined &&
      (!status.expires ||
        Date.parse(status.nextCheck as string) > Date.parse(status.expires as string) ||
        Date.parse(status.nextCheck as string) <= Date.parse(status.issued as string))) ||
    (status.analyzedThrough !== null &&
      status.analyzedThrough !== undefined &&
      (!status.observationsThrough ||
        Date.parse(status.analyzedThrough as string) > Date.parse(status.observationsThrough as string))) ||
    !Array.isArray(status.stages) ||
    status.stages.length > 3 ||
    !status.stages.every(
      (entry) => record(entry) && stages.includes(entry.label as Stage) && validTime(entry.completed),
    ) ||
    !record(status.windows) ||
    !Object.entries(status.windows).every(
      ([label, range]) =>
        stages.includes(label as Stage) &&
        Array.isArray(range) &&
        range.length === 2 &&
        range.every(validTime) &&
        Date.parse(range[0] as string) <= Date.parse(range[1] as string),
    )
  )
    invalid('Invalid progress report')
  return value as unknown as Head
}

export function parseHead(raw: string, expectedKind?: StreamKind): Head {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    invalid('Invalid progress report')
  }
  return validateHead(value, expectedKind)
}

export function validateSurvey(value: unknown): SurveyIndex {
  if (!record(value) || value.schema !== 'boom.survey/1' || !record(value.days)) invalid('Invalid survey dates')
  const dates = Object.entries(value.days)
  if (!dates.length || dates.length > maxSurveyEntries) invalid('Invalid survey dates')
  for (const [date, entry] of dates) {
    if (!surveyBlock.test(date) || !record(entry)) invalid('Invalid survey dates')
    const day = entry as Record<string, unknown>
    const first = day.first
    const through = day.through
    const dayStart = Date.parse(date.slice(0, 10) + 'T00:00:00Z')
    const firstTime = Date.parse(typeof first === 'string' ? first : '')
    const throughTime = Date.parse(typeof through === 'string' ? through : '')
    if (
      !validDigest(day.key) ||
      ![day.reporting, day.pressure, day.events, day.booms].every(
        (number) => Number.isSafeInteger(number) && (number as number) >= 0,
      ) ||
      (day.pressure as number) > (day.reporting as number) ||
      (day.booms as number) > (day.events as number) ||
      typeof first !== 'string' ||
      typeof through !== 'string' ||
      !first.startsWith(date.slice(0, 10)) ||
      !first.endsWith('Z') ||
      !through.endsWith('Z') ||
      !Number.isFinite(dayStart) ||
      new Date(dayStart).toISOString().slice(0, 10) !== date.slice(0, 10) ||
      !Number.isFinite(firstTime) ||
      !Number.isFinite(throughTime) ||
      throughTime <= firstTime ||
      throughTime > dayStart + 86400000
    )
      invalid('Invalid survey dates')
  }
  return value as unknown as SurveyIndex
}

export function parseSurvey(raw: string): SurveyIndex {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    invalid('Invalid survey dates')
  }
  return validateSurvey(value)
}
