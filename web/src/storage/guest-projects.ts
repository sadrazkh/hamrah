export type GuestProject = {
  id: string
  title: string
  archived: boolean
  start: string | null
  deadline: string | null
  taskIds: string[]
  goals: {
    id: string
    title: string
    unit: string
    source: 'manual'
    target: string
    due: string | null
    history: { id: string; sequence: number; day: string; amount: string }[]
  }[]
}

function expect(condition: unknown): asserts condition {
  if (!condition) throw Error('backup.invalid')
}
function fields(row: object, names: string[]) {
  expect(row && Object.keys(row).length === names.length && names.every(key => Object.hasOwn(row, key)))
}
function label(value: string, limit: number) {
  expect(typeof value === 'string' && value.trim() && value.length <= limit && !/[\uD800-\uDFFF]/u.test(value))
}
function date(value: string | null) {
  if (value === null) return
  expect(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    value >= '1900-01-01' && value <= '2200-12-31' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10) === value)
}
const max = 9223372036854775807n
function positive(value: string) {
  expect(typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= max)
  return BigInt(value)
}

// Only the guest task namespace can supply membership. History order is independent of civil day.
export function validateProjects(rows: GuestProject[], tasks: Set<string>, claim: (id: string) => void) {
  expect(Array.isArray(rows) && rows.length > 0 && rows.length <= 200)
  let remaining = 10000
  for (const project of rows) {
    fields(project, ['id','title','archived','start','deadline','taskIds','goals'])
    claim(project.id)
    label(project.title, 120)
    expect(typeof project.archived === 'boolean')
    date(project.start)
    date(project.deadline)
    expect(!project.start || !project.deadline || project.start <= project.deadline)
    expect(Array.isArray(project.taskIds))
    for (const task of project.taskIds) expect(tasks.delete(task))
    expect(Array.isArray(project.goals) && project.goals.length <= 100)
    let available = 1000
    for (const goal of project.goals) {
      fields(goal, ['id','title','unit','target','source','due','history'])
      claim(goal.id)
      label(goal.title, 120)
      label(goal.unit, 24)
      positive(goal.target)
      date(goal.due)
      expect(goal.source === 'manual' && Array.isArray(goal.history))
      available -= goal.history.length
      remaining -= goal.history.length + 1
      expect(available >= 0 && remaining >= 0)
      let total = 0n
      for (const [index, point] of goal.history.entries()) {
        fields(point, ['id','sequence','amount','day'])
        claim(point.id)
        expect(point.sequence === index + 1 && point.day !== null)
        date(point.day)
        total += positive(point.amount)
        expect(total <= max)
      }
    }
  }
  return structuredClone(rows)
}
