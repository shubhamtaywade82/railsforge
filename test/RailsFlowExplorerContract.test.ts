// Contract with Rails Flow Explorer's rfe-mcp. The fixture is the tool list that server provides, captured over stdio.
// The recipe is read from docs/external-mcp-servers.md, so the documentation is what gets tested: it must parse, offer
// exactly the read-only tools, and keep Rails Flow Explorer's own timeout below RailsForge's call timeout.
import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { parseExternalServers } from '../src/mcp/external/ExternalServerConfig'
import { exposeTools, RemoteToolDescriptor } from '../src/mcp/external/ExternalTools'
import { compileObjectSchema } from '../src/mcp/external/JsonSchemaSubset'

const ROOT = path.join(__dirname, '..')
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'external', 'rails-flow-explorer-tools.json')
const DOCS = path.join(ROOT, 'docs', 'external-mcp-servers.md')
const SECTION = '## Example: rails-flow-explorer'
/** Every rfe_* tool except rfe_refresh_graph, which writes the RFE cache. */
const READ_ONLY = [
  'rfe_health', 'rfe_get_capabilities', 'rfe_list_repositories', 'rfe_search_feature', 'rfe_get_feature_graph',
  'rfe_get_symbol', 'rfe_get_source', 'rfe_find_path', 'rfe_impact_analysis', 'rfe_explain_edge', 'rfe_get_changed_impact',
]
/** RailsForge's external calls time out after 60 seconds (DEFAULT_CALL_TIMEOUT_MS in ExternalServerManager.ts). */
const RAILSFORGE_CALL_TIMEOUT_MS = 60_000

const { tools } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as { tools: RemoteToolDescriptor[] }

/** The `railsForge.mcp.servers` value of the first JSON block under the recipe heading. */
function documentedRecipe(): unknown[] {
  const section = fs.readFileSync(DOCS, 'utf8').split(SECTION)[1] ?? ''
  const block = /```json\n([\s\S]*?)\n```/.exec(section)?.[1]
  if (block === undefined) {throw new Error(`no JSON block under "${SECTION}"`)}
  return (JSON.parse(`{${block}}`) as Record<string, unknown[]>)['railsForge.mcp.servers']
}

describe('Rails Flow Explorer (rfe-mcp) as an external MCP server', () => {
  it('provides only tools whose input schemas RailsForge can enforce', () => {
    for (const tool of tools) {
      expect(compileObjectSchema(tool.inputSchema), tool.name).toMatchObject({ ok: true })
    }
  })

  it('the documented recipe parses with no problems', () => {
    const parsed = parseExternalServers(documentedRecipe())
    expect(parsed.problems).toEqual([])
    expect(parsed.servers.map(s => s.id)).toEqual(['rails-flow-explorer'])
  })

  it('the documented recipe offers exactly the read-only tools, each at R2, and never rfe_refresh_graph', () => {
    const [server] = parseExternalServers(documentedRecipe()).servers
    const result = exposeTools(server.id, tools, server.allowTools, server.toolRisk)
    expect(result.problems).toEqual([])
    expect(result.tools.map(t => t.remoteName).sort()).toEqual([...READ_ONLY].sort())
    expect(result.tools.every(t => t.risk === 'R2')).toBe(true)
  })

  it('the documented timeout makes Rails Flow Explorer give up before RailsForge stops the process', () => {
    const [server] = parseExternalServers(documentedRecipe()).servers
    expect(Number(server.env.RFE_MCP_TIMEOUT_MS)).toBeLessThan(RAILSFORGE_CALL_TIMEOUT_MS)
  })
})
