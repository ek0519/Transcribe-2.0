const IDB_NAME = "transcribe_meetings_db"
const IDB_VERSION = 1

export const RETRY_BACKOFF_S: readonly number[] = [
  5, 10, 15, 25, 40, 60, 60, 60, 60, 60,
]
export const MAX_AUTO_RETRIES = RETRY_BACKOFF_S.length

export function getRetryDelaySeconds(retryAttempt: number): number | null {
  if (retryAttempt < 1 || retryAttempt > MAX_AUTO_RETRIES) {
    return null
  }
  return RETRY_BACKOFF_S[retryAttempt - 1]
}

export interface MeetingMetaPayload {
  title: string | null
  meeting_time: string | null
  model: string
  language: string
  traditional_chinese: boolean
  llm_model: string | null
  custom_instructions: string | null
}

export type ChunkUploadStatus = "pending" | "uploading" | "uploaded" | "failed"

export interface ChunkRecord {
  id: string
  meeting_id: string
  chunk_index: number
  blob: Blob
  size: number
  status: ChunkUploadStatus
  retry_count: number
  is_final_chunk: boolean
  meta: MeetingMetaPayload | null
  last_error: string | null
  updated_at: number
}

export interface SessionRecord {
  meeting_id: string
  meta: MeetingMetaPayload
  stopped: boolean
  finalized: boolean
  updated_at: number
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains("chunks")) {
        const chunkStore = db.createObjectStore("chunks", { keyPath: "id" })
        chunkStore.createIndex("by_meeting", "meeting_id", { unique: false })
      }
      if (!db.objectStoreNames.contains("sessions")) {
        db.createObjectStore("sessions", { keyPath: "meeting_id" })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function idbPutChunk(chunk: ChunkRecord): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("chunks", "readwrite")
    tx.objectStore("chunks").put(chunk)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function idbGetChunksByMeeting(
  meetingId: string
): Promise<ChunkRecord[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("chunks", "readonly")
    const idx = tx.objectStore("chunks").index("by_meeting")
    const req = idx.getAll(meetingId)
    req.onsuccess = () => {
      const rows = (req.result as ChunkRecord[] | undefined) ?? []
      rows.sort((a, b) => a.chunk_index - b.chunk_index)
      resolve(rows)
    }
    req.onerror = () => reject(req.error)
  })
}

export async function idbGetAllChunks(): Promise<ChunkRecord[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("chunks", "readonly")
    const req = tx.objectStore("chunks").getAll()
    req.onsuccess = () => resolve((req.result as ChunkRecord[] | undefined) ?? [])
    req.onerror = () => reject(req.error)
  })
}

export async function idbPutSession(session: SessionRecord): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sessions", "readwrite")
    tx.objectStore("sessions").put(session)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function idbGetSession(
  meetingId: string
): Promise<SessionRecord | null> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sessions", "readonly")
    const req = tx.objectStore("sessions").get(meetingId)
    req.onsuccess = () =>
      resolve((req.result as SessionRecord | undefined) ?? null)
    req.onerror = () => reject(req.error)
  })
}

export async function idbGetAllSessions(): Promise<SessionRecord[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sessions", "readonly")
    const req = tx.objectStore("sessions").getAll()
    req.onsuccess = () =>
      resolve((req.result as SessionRecord[] | undefined) ?? [])
    req.onerror = () => reject(req.error)
  })
}

export async function idbDeleteMeeting(meetingId: string): Promise<void> {
  const db = await openDb()
  const chunks = await idbGetChunksByMeeting(meetingId)
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["chunks", "sessions"], "readwrite")
    const cStore = tx.objectStore("chunks")
    for (const c of chunks) cStore.delete(c.id)
    tx.objectStore("sessions").delete(meetingId)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}
