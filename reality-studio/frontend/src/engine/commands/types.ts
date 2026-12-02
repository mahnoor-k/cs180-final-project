export interface Action {
  tool: string
  input: Record<string, unknown>
}

export interface ParseContext {
  objects: { id: string; name: string; label: string; effects: string[] }[]
  detections: { id: string; label: string }[]
  pointing: boolean
  selectedId: string | null
  lastRefId: string | null
}

export interface ParseResult {
  actions: Action[]
  reply: string
}
