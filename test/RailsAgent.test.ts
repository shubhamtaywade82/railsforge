import { spawnSync } from 'child_process'
import { z } from 'zod'
import { existsSync } from 'fs'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RailsAgent } from '../src/agent/RailsAgent'
import { SchemaIndexer } from '../src/rails/SchemaIndexer'
import { RoutesIndexer } from '../src/rails/RoutesIndexer'
import { cassetteFetch, cassettePath } from './support/cassette'

function buildAgent(overrides: Partial<ConstructorParameters<typeof RailsAgent>[2]>): RailsAgent {
  return new RailsAgent(new SchemaIndexer(), new RoutesIndexer(), {
    ollamaHost: 'http://localhost:11434',
    model: 'qwen2.5-coder:14b',
    ...overrides,
  })
}

const OLLAMA_CASSETTE = 'rails-agent-ollama-chat'
const ANTHROPIC_CASSETTE = 'rails-agent-anthropic-message'
const hasAnthropicCassette = existsSync(cassettePath(ANTHROPIC_CASSETTE))

describe('RailsAgent provider dispatch', () => {
  // The Ollama SDK falls back to OLLAMA_API_KEY when no key is passed, so a key set on the
  // developer's machine would add an Authorization header. Clear it for each test.
  let savedOllamaKey: string | undefined
  beforeEach(() => {
    savedOllamaKey = process.env.OLLAMA_API_KEY
    delete process.env.OLLAMA_API_KEY
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    if (savedOllamaKey === undefined) {
      delete process.env.OLLAMA_API_KEY
    } else {
      process.env.OLLAMA_API_KEY = savedOllamaKey
    }
  })

  it('calls Ollama via @nemesis-oss/ollama-sdk by default, with no Authorization header, and parses a real recorded response', async () => {
    // rails-agent-ollama-chat.json was recorded from a genuine LLM call (see
    // test/cassettes/record.mjs) — this validates RailsAgent's response parsing
    // against an actual Ollama-compatible chat-completion payload, not a hand-typed guess.
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    const result = await agent.run('In one sentence, what does ActiveRecord::Base#save do?', {})

    expect(result.success).toBe(true)
    expect(result.iterations).toBe(1)
    expect(result.response).toContain('inserts')
    expect(result.response.toLowerCase()).toContain('database')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://localhost:11434/api/chat')
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('sends Authorization Bearer header when ollamaApiKey is configured for Ollama Cloud', async () => {
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      ollamaHost: 'https://ollama.com',
      model: 'gemma4:31b',
      ollamaApiKey: 'ollama-cloud-token',
    })
    const result = await agent.run('In one sentence, what does ActiveRecord::Base#save do?', {})

    expect(result.success).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://ollama.com/api/chat')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ollama-cloud-token')
  })

  it('routes requests to specific credentials based on modelBindings for Ollama Cloud', async () => {
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      ollamaHost: 'https://ollama.com',
      model: 'gpt-oss:120b',
      ollamaCredentials: {
        free1: { apiKey: 'key-for-free1' },
        free2: { apiKey: 'key-for-free2' },
      },
      ollamaModelBindings: {
        'gemma4:31b': 'free1',
        'gpt-oss:120b': 'free2',
      },
      ollamaDefaultCredential: 'free1',
    })

    const result = await agent.run('In one sentence, what does ActiveRecord::Base#save do?', {})
    expect(result.success).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://ollama.com/api/chat')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer key-for-free2')
  })

  it('reports authenticated provider status when Ollama credentials are configured and reachable', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.6.0' }), { status: 200 })
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      ollamaHost: 'https://ollama.com',
      ollamaApiKey: 'test-key',
    })
    const status = await agent.getProviderStatus()
    expect(status.state).toBe('authenticated')
  })

  it('calls OpenAI with a Bearer token when provider is openai, parsing the same OpenAI-compatible response shape', async () => {
    // RailsAgent's openai and ollama branches both go through the same
    // callOpenAiCompatible parser (see src/agent/RailsAgent.ts) — the recorded
    // Ollama cassette is a genuine example of that exact response shape, so it
    // validates the openai branch's parsing too, without needing a second
    // near-identical recording. Request construction (URL, auth header, model)
    // is asserted independently below, since that part isn't provider-shape-dependent.
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({ provider: 'openai', openaiModel: 'gpt-4o-mini', getApiKey: async () => 'sk-test' })
    const result = await agent.run('In one sentence, what does ActiveRecord::Base#save do?', {})

    expect(result.success).toBe(true)
    expect(result.response).toContain('database')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    expect(JSON.parse(init.body as string).model).toBe('gpt-4o-mini')
  })

  it('sends the shared AI knobs (temperature, max_tokens) to cloud providers and never the Ollama-only ones', async () => {
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      provider: 'openai',
      openaiModel: 'gpt-oss:120b',
      openaiBaseUrl: 'https://openrouter.ai/api',
      temperature: 0.5,
      maxTokens: 4096,
      ollamaNumCtx: 16384,
      ollamaKeepAlive: '5m',
      getApiKey: async () => 'sk-test',
    })
    await agent.run('hello', {})

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    const body = JSON.parse(init.body as string)
    expect(body.model).toBe('gpt-oss:120b')
    expect(body.temperature).toBe(0.5)
    expect(body.max_tokens).toBe(4096)
    // Ollama-only knobs must never leak into a cloud request.
    expect(body.num_ctx).toBeUndefined()
    expect(body.num_predict).toBeUndefined()
    expect(body.repeat_penalty).toBeUndefined()
    expect(body.min_p).toBeUndefined()
    expect(body.keep_alive).toBeUndefined()
  })

  it('sends num_ctx, num_predict, repeat_penalty, min_p and keep_alive to Ollama with configured values', async () => {
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      temperature: 0.1,
      maxTokens: 512,
      ollamaNumCtx: 16384,
      ollamaKeepAlive: '5m',
      ollamaRepeatPenalty: 1.2,
      ollamaMinP: 0.1,
    })
    await agent.run('hello', {})

    const [, init] = fetchMock.mock.calls[0]
    const body = JSON.parse(init.body as string)
    expect(body.options.temperature).toBe(0.1)
    expect(body.options.num_predict).toBe(512)
    expect(body.options.num_ctx).toBe(16384)
    expect(body.options.repeat_penalty).toBe(1.2)
    expect(body.options.min_p).toBe(0.1)
    expect(body.keep_alive).toBe('5m')
  })

  it('fails clearly when provider is openai and no key is configured, without calling fetch', async () => {
    // No cassette needed: this path returns before making any request.
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({ provider: 'openai', getApiKey: async () => undefined })
    const result = await agent.run('hello', {})

    expect(result.success).toBe(false)
    expect(result.response).toContain('No OpenAI API key configured')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.skipIf(!hasAnthropicCassette)(
    'calls Anthropic Messages API with x-api-key and extracts the text content block, parsing a real recorded response',
    async () => {
      const fetchMock = vi.fn(cassetteFetch(ANTHROPIC_CASSETTE))
      vi.stubGlobal('fetch', fetchMock)

      const agent = buildAgent({ provider: 'anthropic', anthropicModel: 'claude-sonnet-4-5', getApiKey: async () => 'anthropic-key' })
      const result = await agent.run('In one sentence, what does ActiveRecord::Base#save do?', {})

      expect(result.success).toBe(true)
      expect(result.response.length).toBeGreaterThan(0)

      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('https://api.anthropic.com/v1/messages')
      const headers = init.headers as Record<string, string>
      expect(headers['x-api-key']).toBe('anthropic-key')
      expect(headers['anthropic-version']).toBeTruthy()
      expect(JSON.parse(init.body as string).model).toBe('claude-sonnet-4-5')
    },
  )

  if (!hasAnthropicCassette) {
    it.todo(
      `anthropic cassette not recorded in this environment (no ANTHROPIC_API_KEY was available) — ` +
      `run 'ANTHROPIC_API_KEY=... node test/cassettes/record.mjs' to record ${ANTHROPIC_CASSETTE}.json and un-skip the test above`,
    )
  }

  it('calls Anthropic with custom anthropicBaseUrl and validates endpoint path', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'Anthropic reply' }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      provider: 'anthropic',
      anthropicBaseUrl: 'https://custom-anthropic.example.com',
      anthropicModel: 'claude-3-5-sonnet',
      getApiKey: async () => 'ant-test-key',
    })
    const result = await agent.run('hello', {})

    expect(result.success).toBe(true)
    expect(result.response).toBe('Anthropic reply')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://custom-anthropic.example.com/v1/messages')
    const headers = init.headers as Record<string, string>
    expect(headers['x-api-key']).toBe('ant-test-key')
  })

  it('rejects cleartext HTTP anthropicBaseUrl for security', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({
      provider: 'anthropic',
      anthropicBaseUrl: 'http://insecure-proxy.com',
      getApiKey: async () => 'ant-test-key',
    })
    const result = await agent.run('hello', {})

    expect(result.success).toBe(false)
    expect(result.response).toContain('Invalid anthropicBaseUrl')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('adds legal-domain guardrails to the system prompt when legal mode is enabled', async () => {
    const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({ legalMode: true })
    await agent.run('Draft a mutual NDA clause for an India-focused SaaS customer.', {})

    const [, init] = fetchMock.mock.calls[0]
    const systemPrompt = (JSON.parse(init.body as string).messages as Array<{ role: string; content: string }>)
      .find(m => m.role === 'system')?.content
    expect(systemPrompt).toContain('Legal-domain skills enabled (lawvable)')
    expect(systemPrompt).toContain('Ask for jurisdiction and governing law')
    expect(systemPrompt).toContain('do not present them as legal advice')
  })

  describe('getProviderStatus (cloud)', () => {
    const jsonRes = (status: number, body: unknown): Response =>
      new Response(JSON.stringify(body), { status, statusText: status === 200 ? 'OK' : 'ERR' })

    it('is unconfigured without a key and never calls fetch', async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      const status = await buildAgent({ provider: 'anthropic', getApiKey: async () => undefined }).getProviderStatus()
      expect(status.state).toBe('unconfigured')
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('is authenticated only when the endpoint accepts the key and lists the model', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => jsonRes(200, { data: [{ id: 'claude-sonnet-4-5' }] })))
      const agent = buildAgent({ provider: 'anthropic', getApiKey: async () => 'k' })
      expect((await agent.getProviderStatus()).state).toBe('authenticated')
      expect(await agent.healthCheck()).toBe(true)
    })

    it('probes custom anthropicBaseUrl with x-api-key and anthropic-version', async () => {
      const fetchMock = vi.fn(async () => jsonRes(200, { data: [{ id: 'claude-sonnet-4-5' }] }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = buildAgent({
        provider: 'anthropic',
        anthropicBaseUrl: 'https://proxy.internal:8443',
        getApiKey: async () => 'ant-probe-key',
      })
      const status = await agent.getProviderStatus()
      expect(status.state).toBe('authenticated')
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('https://proxy.internal:8443/v1/models?limit=1000')
      expect((init.headers as Record<string, string>)['x-api-key']).toBe('ant-probe-key')
      expect((init.headers as Record<string, string>)['anthropic-version']).toBe('2023-06-01')
    })

    it('reports a rejected key, a missing model, and an unreachable endpoint distinctly', async () => {
      const agent = buildAgent({ provider: 'openai', openaiModel: 'gpt-x', getApiKey: async () => 'k' })

      vi.stubGlobal('fetch', vi.fn(async () => jsonRes(401, {})))
      expect(await agent.getProviderStatus()).toMatchObject({ state: 'error', detail: expect.stringContaining('rejected') })

      vi.stubGlobal('fetch', vi.fn(async () => jsonRes(200, { data: [{ id: 'gpt-4o' }] })))
      expect(await agent.getProviderStatus()).toMatchObject({ state: 'error', detail: expect.stringContaining('gpt-x') })

      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ENOTFOUND') }))
      expect((await agent.getProviderStatus()).state).toBe('offline')
      expect(await agent.healthCheck()).toBe(false)
    })
  })

  it(
    'suggestFix tells the model to stay consistent with sibling methods and never close a caller-owned resource',
    async () => {
      // Regression test: applying the AI fix to two methods that share a resource (e.g. two
      // methods each opening a Redis connection) independently, one at a time, previously
      // produced inconsistent fixes — one method gained an injectable `@redis` seam, the
      // other didn't, and the seam's own fix closed `@redis` even when it might be
      // caller-supplied. Both failure modes trace back to instructions missing from the
      // prompt below, not model flakiness — this locks the instructions in place.
      const fetchMock = vi.fn(cassetteFetch(OLLAMA_CASSETTE))
      vi.stubGlobal('fetch', fetchMock)

      const agent = buildAgent({})
      await agent.suggestFix('def foo\n  1\nend', 'Method too short', {
        fileContent: 'class Foo\n  def foo\n    1\n  end\nend',
      })

      const [, init] = fetchMock.mock.calls[0]
      const prompt = (JSON.parse(init.body as string).messages as Array<{ role: string; content: string }>)
        .find(m => m.role === 'user')?.content

      expect(prompt).toContain('sibling method')
      expect(prompt).toContain('Never close, disconnect, or otherwise release an object this snippet did not itself create')
    },
  )

  it('suggestFix accepts module header documentation fixes without triggering the safety guard', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: '# Top-level documentation for StringUtils\nmodule MyToolbox::StringUtils',
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    const fix = await agent.suggestFix(
      'module MyToolbox::StringUtils',
      'Style/Documentation: Missing top-level documentation comment for `module MyToolbox::StringUtils`.',
      { fileContent: 'module MyToolbox::StringUtils\n  def self.slug(s)\n    s.downcase\n  end\nend' },
    )

    expect(fix).toEqual({ type: 'snippet', code: '# Top-level documentation for StringUtils\nmodule MyToolbox::StringUtils' })
  })

  it('suggestFix truncates a whole-class response down to the header for documentation fixes', async () => {
    // Regression test: models frequently answer a Style/Documentation fix on a
    // single-line class header by returning the ENTIRE class (or file). The
    // replacement range only covers the header line, so the body would duplicate
    // the file — the agent must keep only the comment/header portion instead of
    // rejecting the fix outright (which previously made Style/Documentation
    // fixes always report "Fix unavailable").
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: [
            '# Represents an order placed by a customer.',
            'class Order < ApplicationRecord',
            '  belongs_to :customer',
            '  has_many :line_items',
            'end',
          ].join('\n'),
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    const fix = await agent.suggestFix(
      'class Order < ApplicationRecord',
      'Style/Documentation: Missing top-level documentation comment for `class Order`.',
      { fileContent: 'class Order < ApplicationRecord\n  belongs_to :customer\n  has_many :line_items\nend' },
    )

    expect(fix).toEqual({ type: 'snippet', code: '# Represents an order placed by a customer.\nclass Order < ApplicationRecord' })
  })

  it('suggestFix keeps the original header when a comment-only response would delete the class declaration', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: '# Comment only, no class declaration returned',
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    const fix = await agent.suggestFix(
      'class Order < ApplicationRecord',
      'Style/Documentation: Missing top-level documentation comment for `class Order`.',
      { fileContent: 'class Order < ApplicationRecord\nend' },
    )

    expect(fix).toEqual({ type: 'snippet', code: '# Comment only, no class declaration returned\nclass Order < ApplicationRecord' })
  })

  it('suggestFix parses a unified diff response into a patch proposal', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: [
            '--- a/app/models/order.rb',
            '+++ b/app/models/order.rb',
            '@@ -1,3 +1,4 @@',
            ' class Order < ApplicationRecord',
            '+  scope :recent, -> { where(created_at: 1.day.ago..) }',
            ' end',
          ].join('\n'),
        },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    const fix = await agent.suggestFix(
      'class Order < ApplicationRecord\nend',
      'Lint/MissingScope',
      { fileContent: 'class Order < ApplicationRecord\nend' },
    )

    expect(fix).toEqual({
      type: 'patch',
      hunks: [
        {
          file: 'app/models/order.rb',
          oldStart: 0,
          oldLines: ['class Order < ApplicationRecord', 'end'],
          newLines: ['class Order < ApplicationRecord', '  scope :recent, -> { where(created_at: 1.day.ago..) }', 'end'],
        },
      ],
    })
  })

  it('suggestFix retries with a strict format demand when the first response looks like a diff but fails to parse', async () => {
    // Regression test: local models sometimes respond with prose + diff-like
    // fragments that fail parsing. Previously this fell through to the snippet
    // path, splicing diff text into the file and producing invalid Ruby — the
    // exact "response would produce invalid Ruby syntax" rejection in the logs.
    // The first malformed response must trigger a corrective retry, not a snippet.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ message: { content: 'Here is the fix:\n@@ -1,1 +1,1 @@\n-[:create, :update]\n+%i[create update]\n`' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ message: { content: ['@@ -1,1 +1,1 @@', '-[:create, :update]', '+%i[create update]'].join('\n') } }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    const fix = await agent.suggestFix('[:create, :update]', 'Style/SymbolArray', { fileContent: '[:create, :update]' })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [, init] = fetchMock.mock.calls[1]
    const prompt = (JSON.parse(init.body as string).messages as Array<{ role: string; content: string }>)
      .find(m => m.role === 'user')?.content
    expect(prompt).toContain('was not a valid unified diff')
    expect(fix).toEqual({
      type: 'patch',
      hunks: [
        {
          file: null,
          oldStart: 0,
          oldLines: ['[:create, :update]'],
          newLines: ['%i[create update]'],
        },
      ],
    })
  })

  it('suggestFix carries Ruby syntax feedback into the corrected request', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: { content: ['@@ -1,1 +1,1 @@', '-foo', '+bar'].join('\n') },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = buildAgent({})
    await agent.suggestFix('foo', 'Lint/X', { fileContent: 'foo' }, 'syntax error: unexpected end-of-input')

    const [, init] = fetchMock.mock.calls[0]
    const prompt = (JSON.parse(init.body as string).messages as Array<{ role: string; content: string }>)
      .find(m => m.role === 'user')?.content
    expect(prompt).toContain('unexpected end-of-input')
    expect(prompt).toContain('Return a corrected minimal unified diff')
  })
})

describe('RailsAgent vscode-lm provider', () => {
  it('sends the system and user prompts through the injected VS Code LM request', async () => {
    const vscodeLmRequest = vi.fn(async (_system: string, _prompt: string) => 'model answer')
    const agent = buildAgent({ provider: 'vscode-lm', vscodeLmRequest })
    const result = await agent.run('what is a scope?', {})
    expect(result).toMatchObject({ success: true, response: 'model answer' })
    expect(vscodeLmRequest).toHaveBeenCalledTimes(1)
    expect(vscodeLmRequest.mock.calls[0][0]).toContain('RailsForge AI')
    expect(vscodeLmRequest.mock.calls[0][1]).toBe('what is a scope?')
  })

  it('reports model errors and a missing LM API as failures, not exceptions', async () => {
    const failing = buildAgent({ provider: 'vscode-lm', vscodeLmRequest: async () => { throw new Error('consent denied') } })
    expect(await failing.run('x', {})).toMatchObject({ success: false, response: expect.stringContaining('consent denied') })
    const unavailable = buildAgent({ provider: 'vscode-lm' })
    expect(await unavailable.run('x', {})).toMatchObject({ success: false, response: expect.stringContaining('not available') })
  })

  it('delegates status to the injected check', async () => {
    const agent = buildAgent({ provider: 'vscode-lm', vscodeLmStatus: async () => ({ state: 'authenticated', detail: 'GPT (copilot)' }) })
    expect(await agent.getProviderStatus()).toEqual({ state: 'authenticated', detail: 'GPT (copilot)' })
    expect(await agent.healthCheck()).toBe(true)
    expect((await buildAgent({ provider: 'vscode-lm' }).getProviderStatus()).state).toBe('error')
  })
})

describe('RailsAgent semantic context', () => {
  it('injects the graph facts into the system prompt (chat and fix) and tolerates failures', async () => {
    const seen: string[] = []
    const agent = buildAgent({
      provider: 'vscode-lm',
      vscodeLmRequest: async (system) => { seen.push(system); return 'ok' },
      semanticContext: ({ prompt }) => (prompt.includes('Order') ? '## Rails application facts\n### Order — model' : ''),
    })
    await agent.run('speed up Order', { fileName: 'app/models/order.rb' })
    expect(seen[0]).toContain('### Order — model')

    await agent.run('unrelated', {})
    expect(seen[1]).not.toContain('Rails application facts')

    await agent.run('fix Order', { isFix: true, diagnosticMessage: 'Style/X in Order', fileContent: 'class Order; end' })
    expect(seen[2]).toContain('### Order — model')

    const throwing = buildAgent({ provider: 'vscode-lm', vscodeLmRequest: async () => 'fine', semanticContext: () => { throw new Error('graph exploded') } })
    expect(await throwing.run('x', {})).toMatchObject({ success: true, response: 'fine' })
  })
})

describe('RailsAgent skill context', () => {
  it('passes the chat command through and injects skill guidance into chat and fix prompts', async () => {
    const seen: string[] = []
    const requests: Array<{ command?: string; prompt: string }> = []
    const agent = buildAgent({
      provider: 'vscode-lm',
      vscodeLmRequest: async system => { seen.push(system); return 'ok' },
      skillContext: req => { requests.push({ command: req.command, prompt: req.prompt }); return '## Engineering skills\n### rails-active-record — primary' },
    })
    await agent.run('speed this up', { command: 'optimize' })
    expect(requests[0]).toEqual({ command: 'optimize', prompt: 'speed this up' })
    expect(seen[0]).toContain('### rails-active-record — primary')

    await agent.run('fix', { isFix: true, diagnosticMessage: 'Style/X', fileContent: 'class A; end' })
    expect(seen[1]).toContain('### rails-active-record — primary')

    const failing = buildAgent({ provider: 'vscode-lm', vscodeLmRequest: async () => 'fine', skillContext: () => { throw new Error('pack unreadable') } })
    expect(await failing.run('x', {})).toMatchObject({ success: true })
  })
})

describe('RailsAgent isolated requests', () => {
  it('send only the prompt: no schema, routes, project patterns, graph or skills reach the model', async () => {
    const schema = new SchemaIndexer()
    schema.parseSchema('ActiveRecord::Schema.define do\n  create_table "secret_payroll" do |t|\n    t.string "ssn"\n  end\nend\n')
    const routes = new RoutesIndexer()
    routes.parseRoutesDsl('Rails.application.routes.draw do\n  resources :hidden_things\nend\n')
    const semanticContext = vi.fn(() => 'GRAPH-SECRET')
    const skillContext = vi.fn(() => 'SKILL-SECRET')
    const vscodeLmRequest = vi.fn(async (_system: string, _prompt: string) => 'explained')

    const agent = new RailsAgent(schema, routes, {
      ollamaHost: 'http://localhost:11434', model: 'm', provider: 'vscode-lm', vscodeLmRequest, semanticContext, skillContext,
    })
    const result = await agent.run('Explain the Strategy pattern', {
      isolated: true, fileContent: 'FILE-SECRET', fileName: 'secret.rb', selection: 'SEL-SECRET', workspaceRoot: '/proj',
    })

    expect(result).toMatchObject({ success: true, response: 'explained' })
    expect(semanticContext).not.toHaveBeenCalled()
    expect(skillContext).not.toHaveBeenCalled()
    const [system, prompt] = vscodeLmRequest.mock.calls[0]
    expect(prompt).toBe('Explain the Strategy pattern')
    for (const secret of ['secret_payroll', 'hidden_things', 'GRAPH-SECRET', 'SKILL-SECRET', 'FILE-SECRET', 'SEL-SECRET', 'secret.rb']) {
      expect(system).not.toContain(secret)
      expect(prompt).not.toContain(secret)
    }
  })

  it('non-isolated requests still include project context (guards against the flag leaking)', async () => {
    const schema = new SchemaIndexer()
    schema.parseSchema('ActiveRecord::Schema.define do\n  create_table "widgets" do |t|\n    t.string "name"\n  end\nend\n')
    const vscodeLmRequest = vi.fn(async (_system: string, _prompt: string) => 'ok')
    const agent = new RailsAgent(schema, new RoutesIndexer(), { ollamaHost: 'x', model: 'm', provider: 'vscode-lm', vscodeLmRequest })
    await agent.run('hello', {})
    expect(vscodeLmRequest.mock.calls[0][0]).toContain('widgets')
  })
})

describe('RailsAgent tool loop', () => {
  const loopSettings = { enabled: true, maxSteps: 3, verifySyntax: false }
  const toolCall = '```tool\n{"name":"get_schema","arguments":{"model":"Order"}}\n```'
  const agentWith = (replies: string[], extra: Partial<ConstructorParameters<typeof RailsAgent>[2]> = {}) => {
    const requests: Array<{ system: string; user: string }> = []
    let i = 0
    const run = vi.fn(async () => 'orders(id, user_id)')
    const agent = new RailsAgent(new SchemaIndexer(), new RoutesIndexer(), {
      ollamaHost: 'x', model: 'm', provider: 'vscode-lm',
      vscodeLmRequest: async (system: string, user: string) => { requests.push({ system, user }); return replies[Math.min(i++, replies.length - 1)] },
      toolLoop: loopSettings,
      loopTools: () => [{ name: 'get_schema', description: 'Reads the schema.', inputSchema: { model: z.string().optional() }, run }],
      ...extra,
    })
    return { agent, requests, run }
  }

  it('lets the model call a read-only tool and answers from the result', async () => {
    const { agent, requests, run } = agentWith([toolCall, 'Order has user_id.'])
    const result = await agent.run('Describe Order', {})
    expect(run).toHaveBeenCalledWith({ model: 'Order' })
    expect(result).toEqual({ success: true, response: 'Order has user_id.', iterations: 2 })
    expect(requests[0].system).toContain('Available tools:')
    expect(requests[1].user).toContain('orders(id, user_id)')
  })

  it('does not use the loop when disabled, for fix flows, or for isolated requests', async () => {
    const disabled = agentWith([toolCall], { toolLoop: { ...loopSettings, enabled: false } })
    expect((await disabled.agent.run('p', {})).response).toBe(toolCall)
    expect(disabled.run).not.toHaveBeenCalled()

    const fix = agentWith([toolCall])
    expect((await fix.agent.run('p', { isFix: true, diagnosticMessage: 'x' })).response).toBe(toolCall)

    const isolated = agentWith([toolCall])
    expect((await isolated.agent.run('p', { isolated: true })).response).toBe(toolCall)
    expect(isolated.run).not.toHaveBeenCalled()
  })

  it('syntax-checks Ruby in the answer when enabled and says what it checked', async () => {
    const ruby = spawnSync('ruby', ['-v']).status === 0
    if (!ruby) {return}
    const { agent } = agentWith(['```ruby\nclass A\n  def b; end\nend\n```'], { toolLoop: { ...loopSettings, verifySyntax: true }, loopTools: () => [] })
    const result = await agent.run('write a class', {})
    expect(result.response).toContain('syntax checked with `ruby -c`: 1 block(s) OK')
  })
})
