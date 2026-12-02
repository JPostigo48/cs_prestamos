import type { ArchitectureData, BacklogItem, DbDocument, GitData, OpenApiDocument, PlanningData, TeamData } from '../types'

const base = `${import.meta.env.BASE_URL}generated/project`

async function readGenerated<T>(file: string): Promise<T | null> {
  try {
    const response = await fetch(`${base}/${file}`)
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  }
}

export const projectDocumentation = {
  canonicalTerms: () => readGenerated<{ source: string; content: string }>('terms.json'),
  modelContexts: () => readGenerated<Record<string, { file: string; title: string }[]>>('diagrams/contextos.json'),
  planning: () => readGenerated<PlanningData>('planning.json'),
  backlog: () => readGenerated<BacklogItem[]>('backlog.json'),
  architecture: () => readGenerated<ArchitectureData>('architecture.json'),
  team: () => readGenerated<TeamData>('team.json'),
  git: () => readGenerated<GitData>('git.json'),
  openApi: () => readGenerated<OpenApiDocument>('openapi.json'),
  database: () => readGenerated<DbDocument>('db.json'),
}
