import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { makeCtx } from "../test-helpers.js"

const STATE_DB_MAC =
  "~/Library/Application Support/Cursor/User/globalStorage/state.vscdb"
const STATE_DB_LINUX = "~/.config/Cursor/User/globalStorage/state.vscdb"

const loadPlugin = async () => {
  await import("./plugin.js")
  return globalThis.__openusage_plugin
}

async function probeCursorPlan(planInfo) {
  const ctx = makeCtx()
  ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
  ctx.host.http.request.mockImplementation((opts) => {
    const url = String(opts.url)
    if (url.includes("GetCurrentPeriodUsage")) {
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          billingCycleEnd: "1775234693029",
        }),
      }
    }
    if (url.includes("GetPlanInfo")) {
      return { status: 200, bodyText: JSON.stringify({ planInfo }) }
    }
    return { status: 200, bodyText: "{}" }
  })
  const plugin = await loadPlugin()
  return plugin.probe(ctx)
}

function makeJwt(payload) {
  const jwtPayload = Buffer.from(JSON.stringify(payload), "utf8")
    .toString("base64")
    .replace(/=+$/g, "")
  return `a.${jwtPayload}.c`
}

// Answers get-filtered-usage-events like the API: only events inside [startDate, endDate], paged by pageSize.
function usageEventsResponse(opts, events) {
  const body = JSON.parse(opts.bodyText)
  const start = Number(body.startDate)
  const end = Number(body.endDate)
  const inRange = events.filter((event) => Number(event.timestamp) >= start && Number(event.timestamp) <= end)
  const from = (body.page - 1) * body.pageSize
  return {
    status: 200,
    bodyText: JSON.stringify({
      totalUsageEventsCount: inRange.length,
      usageEventsDisplay: inRange.slice(from, from + body.pageSize),
    }),
  }
}

describe("cursor plugin", () => {
  beforeEach(() => {
    delete globalThis.__openusage_plugin
    vi.resetModules()
  })

  it("throws when no token", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([]))
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Not logged in")
  })

  it("loads tokens from Linux Cursor state.vscdb when macOS path is empty", async () => {
    const ctx = makeCtx()
    const linuxToken = makeJwt({ exp: 9999999999, sub: "auth0|linux-user" })

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (db === STATE_DB_MAC) return JSON.stringify([])
      if (db === STATE_DB_LINUX && String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: linuxToken }])
      }
      if (db === STATE_DB_LINUX && String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "linux-refresh-token" }])
      }
      return JSON.stringify([])
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        expect(opts.headers.Authorization).toBe("Bearer " + linuxToken)
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400 },
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    const queriedDbs = [...new Set(ctx.host.sqlite.query.mock.calls.map((call) => call[0]))]
    expect(queriedDbs).toContain(STATE_DB_MAC)
    expect(queriedDbs).toContain(STATE_DB_LINUX)
  })

  it("persists refreshed token to the Linux sqlite path it was loaded from", async () => {
    const ctx = makeCtx()
    const expiredAccessToken = makeJwt({ exp: 1 })
    const refreshedAccessToken = makeJwt({ exp: 9999999999 })

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (db === STATE_DB_MAC) return JSON.stringify([])
      if (db === STATE_DB_LINUX && String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: expiredAccessToken }])
      }
      if (db === STATE_DB_LINUX && String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "linux-refresh-token" }])
      }
      return JSON.stringify([])
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ access_token: refreshedAccessToken }),
        }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400 },
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(ctx.host.sqlite.exec).toHaveBeenCalled()
    const execDb = ctx.host.sqlite.exec.mock.calls[0][0]
    expect(execDb).toBe(STATE_DB_LINUX)
  })

  it("loads tokens from keychain when sqlite has none", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([]))
    ctx.host.keychain.readGenericPassword.mockImplementation((service) => {
      if (service === "cursor-access-token") return "keychain-access-token"
      if (service === "cursor-refresh-token") return "keychain-refresh-token"
      return null
    })
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({
        enabled: true,
        planUsage: { totalSpend: 1200, limit: 2400 },
      }),
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(ctx.host.keychain.readGenericPassword).toHaveBeenCalledWith("cursor-access-token")
    expect(ctx.host.keychain.readGenericPassword).toHaveBeenCalledWith("cursor-refresh-token")
  })

  it("uses OPENUSAGE_CURSOR_CONFIG_DIR sqlite and skips keychain", async () => {
    const ctx = makeCtx()
    const pinnedDb = "/tmp/cursor-work/User/globalStorage/state.vscdb"
    const pinnedToken = makeJwt({ exp: 9999999999, sub: "auth0|pinned" })
    ctx.host.env.get.mockImplementation((name) => {
      if (name === "OPENUSAGE_CURSOR_CONFIG_DIR") return "/tmp/cursor-work"
      return null
    })
    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (db === pinnedDb && String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: pinnedToken }])
      }
      if (db === pinnedDb && String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "pinned-refresh" }])
      }
      return JSON.stringify([])
    })
    ctx.host.keychain.readGenericPassword.mockImplementation(() => {
      throw new Error("keychain should not be read for pinned cursor home")
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        expect(opts.headers.Authorization).toBe("Bearer " + pinnedToken)
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400 },
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(ctx.host.keychain.readGenericPassword).not.toHaveBeenCalled()
    const queriedDbs = [...new Set(ctx.host.sqlite.query.mock.calls.map((call) => call[0]))]
    expect(queriedDbs).toEqual([pinnedDb])
  })

  describe("encrypted Cursor app token", () => {
    const CLI_AUTH = "~/.config/cursor/auth.json"
    const ENCRYPTED = "cursor-safe-storage:v1:AAAA+bbbb/cccc"

    const encryptedSqlite = (ctx) => {
      ctx.host.sqlite.query.mockImplementation((db, sql) => {
        if (String(sql).includes("cursorAuth/accessToken") || String(sql).includes("cursorAuth/refreshToken")) {
          return JSON.stringify([{ value: ENCRYPTED }])
        }
        return JSON.stringify([])
      })
    }

    const seedCliAuth = (ctx, token) => {
      ctx.host.fs.writeText(CLI_AUTH, JSON.stringify({ accessToken: token, refreshToken: token }))
      ctx.host.fs.writeText.mockClear()
    }

    const okUsage = { status: 200, bodyText: JSON.stringify({ enabled: true, planUsage: { totalSpend: 1200, limit: 2400 } }) }
    const requestUrls = (ctx) => ctx.host.http.request.mock.calls.map((call) => String(call[0].url))
    const usageAuthHeaders = (ctx) => ctx.host.http.request.mock.calls
      .filter((call) => String(call[0].url).includes("GetCurrentPeriodUsage"))
      .map((call) => call[0].headers.Authorization)

    it("skips the encrypted state.vscdb token and uses the Cursor CLI auth file", async () => {
      const ctx = makeCtx()
      const cliToken = makeJwt({ exp: 9999999999, sub: "google-oauth2|user_cli" })
      encryptedSqlite(ctx)
      seedCliAuth(ctx, cliToken)
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      const result = plugin.probe(ctx)

      expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
      expect(usageAuthHeaders(ctx)).toEqual(["Bearer " + cliToken])
      expect(requestUrls(ctx).some((url) => url.includes("/oauth/token"))).toBe(false)
      expect(ctx.host.sqlite.exec).not.toHaveBeenCalled()
    })

    it("skips an expired Cursor CLI token with one warning and does not refresh or write it", async () => {
      const ctx = makeCtx()
      const expired = makeJwt({ exp: 1, sub: "google-oauth2|user_cli" })
      encryptedSqlite(ctx)
      seedCliAuth(ctx, expired)
      ctx.host.http.request.mockReturnValue({ status: 401, bodyText: "{}" })

      const plugin = await loadPlugin()
      expect(() => plugin.probe(ctx)).toThrow("Cursor app sign-in is encrypted")
      expect(ctx.host.http.request).not.toHaveBeenCalled()
      expect(ctx.host.fs.writeText).not.toHaveBeenCalled()
      expect(ctx.host.keychain.writeGenericPassword).not.toHaveBeenCalled()
      expect(ctx.host.sqlite.exec).not.toHaveBeenCalled()
      const expiredWarns = ctx.host.log.warn.mock.calls.filter((call) => String(call[0]).includes("expired"))
      expect(expiredWarns).toHaveLength(1)
    })

    it("reports an encrypted app sign-in without any request when no CLI auth exists", async () => {
      const ctx = makeCtx()
      encryptedSqlite(ctx)

      const plugin = await loadPlugin()
      expect(() => plugin.probe(ctx)).toThrow("Cursor app sign-in is encrypted")
      expect(ctx.host.http.request).not.toHaveBeenCalled()
    })

    it.each([
      ["refresh-only", { refreshToken: "cli-refresh" }],
      ["encrypted access token", { accessToken: ENCRYPTED, refreshToken: "cli-refresh" }],
    ])("ignores a CLI auth file without a usable access token (%s)", async (_name, auth) => {
      const ctx = makeCtx()
      encryptedSqlite(ctx)
      ctx.host.fs.writeText(CLI_AUTH, JSON.stringify(auth))

      const plugin = await loadPlugin()
      expect(() => plugin.probe(ctx)).toThrow("Cursor app sign-in is encrypted")
      expect(ctx.host.http.request).not.toHaveBeenCalled()
    })

    it.each(["OPENUSAGE_CURSOR_CONFIG_DIR", "OPENUSAGE_CURSOR_STATE_DB"])(
      "does not read the CLI auth file for a home pinned by %s",
      async (pinVar) => {
        const ctx = makeCtx()
        ctx.host.env.get.mockImplementation((name) => (name === pinVar ? "/tmp/cursor-work" : null))
        encryptedSqlite(ctx)
        seedCliAuth(ctx, makeJwt({ exp: 9999999999, sub: "google-oauth2|user_cli" }))
        ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
          "cursor::session": {
            key: makeJwt({ exp: 9999999999, sub: "auth0|grok-home" }),
            oidc_issuer: "https://cursor.com",
          },
        }))
        const exists = vi.spyOn(ctx.host.fs, "exists")
        const readText = vi.spyOn(ctx.host.fs, "readText")

        const plugin = await loadPlugin()
        expect(() => plugin.probe(ctx)).toThrow("Cursor app sign-in is encrypted")
        expect(ctx.host.http.request).not.toHaveBeenCalled()
        expect(exists).not.toHaveBeenCalledWith(CLI_AUTH)
        expect(readText).not.toHaveBeenCalledWith(CLI_AUTH)
        expect(readText).not.toHaveBeenCalledWith("~/.grok/auth.json")
      }
    )
  })

  describe("legacy CLI file and Grok home auth", () => {
    const okUsage = {
      status: 200,
      bodyText: JSON.stringify({ enabled: true, planUsage: { totalSpend: 1200, limit: 2400 } }),
    }
    const futureExp = 9999999999

    const usageCall = (ctx) => ctx.host.http.request.mock.calls.find((call) => (
      String(call[0].url).includes("GetCurrentPeriodUsage")
    ))

    const seedEmptySqlite = (ctx) => {
      ctx.host.sqlite.query.mockReturnValue(JSON.stringify([]))
    }

    it("reads the legacy CLI auth file under XDG_CONFIG_HOME", async () => {
      const ctx = makeCtx()
      const xdgToken = makeJwt({ exp: futureExp, sub: "auth0|xdg" })
      const defaultToken = makeJwt({ exp: futureExp, sub: "auth0|default-cli" })
      ctx.host.env.get.mockImplementation((name) => (name === "XDG_CONFIG_HOME" ? "/xdg-home" : null))
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("/xdg-home/cursor/auth.json", JSON.stringify({ accessToken: xdgToken }))
      ctx.host.fs.writeText("~/.config/cursor/auth.json", JSON.stringify({ accessToken: defaultToken }))
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      const result = plugin.probe(ctx)

      expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + xdgToken)
    })

    it("uses a Grok home cursor session after an expired legacy CLI token", async () => {
      const ctx = makeCtx()
      const expired = makeJwt({ exp: 1, sub: "auth0|expired-cli" })
      const cursorToken = makeJwt({ exp: futureExp, sub: "auth0|grok-cursor" })
      const xaiToken = "xai-token-not-for-cursor"
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.config/cursor/auth.json", JSON.stringify({ accessToken: expired }))
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "https://auth.x.ai::x": {
          key: xaiToken,
          oidc_issuer: "https://auth.x.ai",
        },
      }))
      ctx.host.fs.writeText("~/.grok-cursor/auth.json", JSON.stringify({
        "https://auth.x.ai::x": {
          key: xaiToken,
          oidc_issuer: "https://auth.x.ai",
        },
        "cursor::session": {
          key: cursorToken,
          refresh_token: "grok-refresh-not-used",
          oidc_issuer: "https://cursor.com",
        },
      }))
      ctx.host.fs.writeText.mockClear()
      const listDir = vi.spyOn(ctx.host.fs, "listDir")
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      const result = plugin.probe(ctx)

      expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
      expect(listDir).toHaveBeenCalledWith("~")
      expect(listDir.mock.results.some((entry) => (
        Array.isArray(entry.value) && entry.value.includes(".grok-cursor")
      ))).toBe(true)
      const call = usageCall(ctx)[0]
      expect(call.headers.Authorization).toBe("Bearer " + cursorToken)
      expect(ctx.host.http.request.mock.calls.some((entry) => (
        entry[0].headers && entry[0].headers.Authorization === "Bearer " + xaiToken
      ))).toBe(false)
      expect(ctx.host.http.request.mock.calls.some((entry) => String(entry[0].url).includes("/oauth/token"))).toBe(false)
      expect(ctx.host.fs.writeText.mock.calls.filter((entry) => String(entry[0]).includes(".grok"))).toEqual([])
      expect(ctx.host.sqlite.exec).not.toHaveBeenCalled()
      expect(ctx.host.keychain.writeGenericPassword).not.toHaveBeenCalled()
      const expiredWarns = ctx.host.log.warn.mock.calls.filter((entry) => String(entry[0]).includes("expired"))
      expect(expiredWarns).toHaveLength(1)
    })

    it("ignores an xAI entry in a Grok home", async () => {
      const ctx = makeCtx()
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "https://auth.x.ai::x": {
          key: makeJwt({ exp: futureExp, sub: "auth0|xai-only" }),
          oidc_issuer: "https://auth.x.ai",
        },
      }))

      const plugin = await loadPlugin()
      expect(() => plugin.probe(ctx)).toThrow("Not logged in")
      expect(ctx.host.http.request).not.toHaveBeenCalled()
    })

    it("uses a Grok home entry selected by the Cursor issuer", async () => {
      const ctx = makeCtx()
      const cursorToken = makeJwt({ exp: futureExp, sub: "auth0|issuer" })
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "https://auth.x.ai::x": {
          key: "xai-token-not-for-cursor",
          oidc_issuer: "https://auth.x.ai",
        },
        session: {
          key: cursorToken,
          oidc_issuer: "https://cursor.com",
        },
      }))
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      plugin.probe(ctx)

      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + cursorToken)
    })

    it("does not use an xAI-prefixed entry when its issuer is Cursor", async () => {
      const ctx = makeCtx()
      const conflictToken = makeJwt({ exp: futureExp, sub: "auth0|conflict" })
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "https://auth.x.ai::x": {
          key: conflictToken,
          oidc_issuer: "https://cursor.com",
        },
      }))

      const plugin = await loadPlugin()
      expect(() => plugin.probe(ctx)).toThrow("Not logged in")
      expect(ctx.host.http.request).not.toHaveBeenCalled()
    })

    it("reads GROK_HOME before ~/.grok and does not read the same home twice", async () => {
      const ctx = makeCtx()
      const homeToken = makeJwt({ exp: futureExp, sub: "auth0|grok-env" })
      const laterToken = makeJwt({ exp: futureExp, sub: "auth0|dot-grok" })
      ctx.host.env.get.mockImplementation((name) => (name === "GROK_HOME" ? "~/.grok-cursor" : null))
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.grok-cursor/auth.json", JSON.stringify({
        "cursor::session": { key: homeToken, oidc_issuer: "https://cursor.com" },
      }))
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "cursor::session": { key: laterToken, oidc_issuer: "https://cursor.com" },
      }))
      const readText = vi.spyOn(ctx.host.fs, "readText")
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      plugin.probe(ctx)

      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + homeToken)
      expect(readText.mock.calls.filter((call) => call[0] === "~/.grok-cursor/auth.json")).toHaveLength(1)
    })

    it("does not read a Grok home again when the scan lists the same path", async () => {
      const ctx = makeCtx()
      const laterToken = makeJwt({ exp: futureExp, sub: "auth0|grok-z" })
      ctx.host.env.get.mockImplementation((name) => (name === "GROK_HOME" ? "~/.grok-cursor" : null))
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.grok-cursor/auth.json", JSON.stringify({
        "https://auth.x.ai::x": { key: "xai-token-not-for-cursor", oidc_issuer: "https://auth.x.ai" },
      }))
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "https://auth.x.ai::x": { key: "xai-token-not-for-cursor", oidc_issuer: "https://auth.x.ai" },
      }))
      ctx.host.fs.writeText("~/.grok-z/auth.json", JSON.stringify({
        "cursor::session": { key: laterToken, oidc_issuer: "https://cursor.com" },
      }))
      const readText = vi.spyOn(ctx.host.fs, "readText")
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      plugin.probe(ctx)

      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + laterToken)
      expect(readText.mock.calls.filter((call) => call[0] === "~/.grok-cursor/auth.json")).toHaveLength(1)
      expect(readText.mock.calls.filter((call) => call[0] === "~/.grok/auth.json")).toHaveLength(1)
    })

    it("tries other ~/.grok* homes in name order", async () => {
      const ctx = makeCtx()
      const firstToken = makeJwt({ exp: futureExp, sub: "auth0|grok-a" })
      const secondToken = makeJwt({ exp: futureExp, sub: "auth0|grok-b" })
      seedEmptySqlite(ctx)
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "https://auth.x.ai::x": { key: "xai-token-not-for-cursor", oidc_issuer: "https://auth.x.ai" },
      }))
      ctx.host.fs.writeText("~/.grok-b/auth.json", JSON.stringify({
        "cursor::session": { key: secondToken, oidc_issuer: "https://cursor.com" },
      }))
      ctx.host.fs.writeText("~/.grok-a/auth.json", JSON.stringify({
        "cursor::session": { key: firstToken, oidc_issuer: "https://cursor.com" },
      }))
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      plugin.probe(ctx)

      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + firstToken)
    })

    it("reads only OPENUSAGE_CURSOR_GROK_HOME when that home is pinned", async () => {
      const ctx = makeCtx()
      const pinnedToken = makeJwt({ exp: futureExp, sub: "auth0|pinned-grok" })
      const sqliteToken = makeJwt({ exp: futureExp, sub: "auth0|sqlite" })
      ctx.host.env.get.mockImplementation((name) => (
        name === "OPENUSAGE_CURSOR_GROK_HOME" ? "/pinned/grok-home" : null
      ))
      ctx.host.sqlite.query.mockImplementation(() => JSON.stringify([{ value: sqliteToken }]))
      ctx.host.keychain.readGenericPassword.mockReturnValue("keychain-access-token")
      ctx.host.fs.writeText("/pinned/grok-home/auth.json", JSON.stringify({
        "https://auth.x.ai::x": { key: "xai-token-not-for-cursor", oidc_issuer: "https://auth.x.ai" },
        "cursor::session": {
          key: pinnedToken,
          refresh_token: "not-used",
          oidc_issuer: "https://cursor.com",
        },
      }))
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "cursor::session": {
          key: makeJwt({ exp: futureExp, sub: "auth0|other-grok" }),
          oidc_issuer: "https://cursor.com",
        },
      }))
      ctx.host.fs.writeText("~/.config/cursor/auth.json", JSON.stringify({
        accessToken: makeJwt({ exp: futureExp, sub: "auth0|cli" }),
      }))
      ctx.host.fs.writeText.mockClear()
      const listDir = vi.spyOn(ctx.host.fs, "listDir")
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      plugin.probe(ctx)

      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + pinnedToken)
      expect(ctx.host.sqlite.query).not.toHaveBeenCalled()
      expect(ctx.host.keychain.readGenericPassword).not.toHaveBeenCalled()
      expect(listDir).not.toHaveBeenCalled()
      expect(ctx.host.http.request.mock.calls.some((entry) => String(entry[0].url).includes("/oauth/token"))).toBe(false)
      expect(ctx.host.fs.writeText.mock.calls.filter((entry) => String(entry[0]).includes(".grok"))).toEqual([])
      expect(ctx.host.fs.writeText).not.toHaveBeenCalled()
    })

    it("reads only OPENUSAGE_CURSOR_CLI_CONFIG_DIR/auth.json when that directory is pinned", async () => {
      const ctx = makeCtx()
      const pinnedToken = makeJwt({ exp: futureExp, sub: "auth0|pinned-cli" })
      const sqliteToken = makeJwt({ exp: futureExp, sub: "auth0|sqlite" })
      ctx.host.env.get.mockImplementation((name) => (
        name === "OPENUSAGE_CURSOR_CLI_CONFIG_DIR" ? "/pinned/cli" : null
      ))
      ctx.host.sqlite.query.mockImplementation(() => JSON.stringify([{ value: sqliteToken }]))
      ctx.host.keychain.readGenericPassword.mockReturnValue("keychain-access-token")
      ctx.host.fs.writeText("/pinned/cli/auth.json", JSON.stringify({ accessToken: pinnedToken, refreshToken: "cli-refresh" }))
      ctx.host.fs.writeText("~/.config/cursor/auth.json", JSON.stringify({
        accessToken: makeJwt({ exp: futureExp, sub: "auth0|default-cli" }),
      }))
      ctx.host.fs.writeText("~/.grok/auth.json", JSON.stringify({
        "cursor::session": {
          key: makeJwt({ exp: futureExp, sub: "auth0|grok" }),
          oidc_issuer: "https://cursor.com",
        },
      }))
      const readText = vi.spyOn(ctx.host.fs, "readText")
      ctx.host.http.request.mockReturnValue(okUsage)

      const plugin = await loadPlugin()
      plugin.probe(ctx)

      expect(usageCall(ctx)[0].headers.Authorization).toBe("Bearer " + pinnedToken)
      expect(ctx.host.sqlite.query).not.toHaveBeenCalled()
      expect(ctx.host.keychain.readGenericPassword).not.toHaveBeenCalled()
      expect(readText).toHaveBeenCalledWith("/pinned/cli/auth.json")
      expect(readText).not.toHaveBeenCalledWith("~/.config/cursor/auth.json")
      expect(readText).not.toHaveBeenCalledWith("~/.grok/auth.json")
      expect(ctx.host.http.request.mock.calls.some((entry) => String(entry[0].url).includes("/oauth/token"))).toBe(false)
    })
  })

  it("refreshes keychain access token and persists to keychain source", async () => {
    const ctx = makeCtx()
    const expiredPayload = Buffer.from(JSON.stringify({ exp: 1 }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const expiredAccessToken = `a.${expiredPayload}.c`
    const freshPayload = Buffer.from(JSON.stringify({ exp: 9999999999 }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const refreshedAccessToken = `a.${freshPayload}.c`

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([]))
    ctx.host.keychain.readGenericPassword.mockImplementation((service) => {
      if (service === "cursor-access-token") return expiredAccessToken
      if (service === "cursor-refresh-token") return "keychain-refresh-token"
      return null
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ access_token: refreshedAccessToken }),
        }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400 },
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(ctx.host.keychain.writeGenericPassword).toHaveBeenCalledWith(
      "cursor-access-token",
      refreshedAccessToken
    )
    expect(ctx.host.sqlite.exec).not.toHaveBeenCalled()
  })

  it("prefers sqlite tokens when sqlite and keychain both have tokens", async () => {
    const ctx = makeCtx()
    const sqlitePayload = Buffer.from(JSON.stringify({ exp: 9999999999 }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const sqliteToken = `a.${sqlitePayload}.c`
    const keychainPayload = Buffer.from(JSON.stringify({ exp: 9999999999, sub: "keychain" }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const keychainToken = `a.${keychainPayload}.c`

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: sqliteToken }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "sqlite-refresh-token" }])
      }
      return JSON.stringify([])
    })
    ctx.host.keychain.readGenericPassword.mockImplementation((service) => {
      if (service === "cursor-access-token") return keychainToken
      if (service === "cursor-refresh-token") return "keychain-refresh-token"
      return null
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        expect(opts.headers.Authorization).toBe("Bearer " + sqliteToken)
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400 },
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(ctx.host.keychain.readGenericPassword).toHaveBeenCalledWith("cursor-access-token")
    expect(ctx.host.keychain.readGenericPassword).toHaveBeenCalledWith("cursor-refresh-token")
  })

  it("prefers keychain when sqlite looks free and token subjects differ", async () => {
    const ctx = makeCtx()
    const sqlitePayload = Buffer.from(
      JSON.stringify({ exp: 9999999999, sub: "google-oauth2|sqlite-user" }),
      "utf8"
    )
      .toString("base64")
      .replace(/=+$/g, "")
    const sqliteToken = `a.${sqlitePayload}.c`

    const keychainPayload = Buffer.from(
      JSON.stringify({ exp: 9999999999, sub: "auth0|keychain-user" }),
      "utf8"
    )
      .toString("base64")
      .replace(/=+$/g, "")
    const keychainToken = `a.${keychainPayload}.c`

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: sqliteToken }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "sqlite-refresh-token" }])
      }
      if (String(sql).includes("cursorAuth/stripeMembershipType")) {
        return JSON.stringify([{ value: "free" }])
      }
      return JSON.stringify([])
    })
    ctx.host.keychain.readGenericPassword.mockImplementation((service) => {
      if (service === "cursor-access-token") return keychainToken
      if (service === "cursor-refresh-token") return "keychain-refresh-token"
      return null
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        expect(opts.headers.Authorization).toBe("Bearer " + keychainToken)
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          enabled: true,
          planUsage: { totalSpend: 1200, limit: 2400 },
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
  })

  it("throws on sqlite errors when reading token", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockImplementation(() => {
      throw new Error("boom")
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Not logged in")
    expect(ctx.host.log.warn).toHaveBeenCalled()
  })

  it("throws on disabled usage", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({ enabled: false }),
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("No active Cursor subscription.")
  })

  it("throws on missing plan usage data", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({ enabled: true }),
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("No active Cursor subscription.")
  })

  it("accepts team usage when enabled flag is missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770064133000",
            billingCycleEnd: "1772483333000",
            planUsage: { totalSpend: 8474, limit: 2000, bonusSpend: 6474 },
            spendLimitUsage: {
              pooledLimit: 60000,
              pooledRemaining: 19216,
            },
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ planInfo: { planName: "Team" } }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Team")
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    expect(totalLine).toBeTruthy()
    expect(totalLine.format).toEqual({ kind: "dollars" })
    expect(totalLine.used).toBe(84.74)
    expect(totalLine.limit).toBe(20)
    expect(result.lines.find((line) => line.label === "Bonus spend")?.value).toBe("$64.74")
  })

  it("throws on missing total usage limit", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({
        enabled: true,
        planUsage: { totalSpend: 1200 }, // missing limit
      }),
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Total usage limit missing")
  })

  it("uses percent-only usage when totalPercentUsed exists but limit is missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: "1772556293029",
            billingCycleEnd: "1775234693029",
            planUsage: {
              autoPercentUsed: 0,
              apiPercentUsed: 0,
              totalPercentUsed: 0,
            },
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Free" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        throw new Error("unexpected REST usage fallback")
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Free")
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    expect(totalLine).toBeTruthy()
    expect(totalLine.format).toEqual({ kind: "percent" })
    expect(totalLine.used).toBe(0)
    expect(totalLine.limit).toBe(100)
  })

  it("uses percent-only free usage when pooledLimit is zero", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: "1772556293029",
            billingCycleEnd: "1775234693029",
            planUsage: {
              autoPercentUsed: 0,
              apiPercentUsed: 0,
              totalPercentUsed: 0,
            },
            spendLimitUsage: { pooledLimit: 0, pooledRemaining: 0 },
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Free" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        throw new Error("unexpected REST usage fallback")
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Free")
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    expect(totalLine).toBeTruthy()
    expect(totalLine.format).toEqual({ kind: "percent" })
    expect(totalLine.used).toBe(0)
    expect(totalLine.limit).toBe(100)
  })

  it("renders percent-only usage when plan info is unavailable", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: "1772556293029",
            billingCycleEnd: "1775234693029",
            planUsage: {
              totalPercentUsed: 42,
            },
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return { status: 503, bodyText: "" }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        throw new Error("unexpected REST usage fallback")
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBeNull()
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    expect(totalLine).toBeTruthy()
    expect(totalLine.format).toEqual({ kind: "percent" })
    expect(totalLine.used).toBe(42)
    expect(totalLine.limit).toBe(100)
  })

  it("falls back to computed percent when totalSpend missing and no totalPercentUsed", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({
        enabled: true,
        planUsage: { limit: 2400, remaining: 1200 },
      }),
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const planLine = result.lines.find((l) => l.label === "Total usage")
    expect(planLine).toBeTruthy()
    expect(planLine.format).toEqual({ kind: "percent" })
    // computed = (2400 - 1200) / 2400 * 100 = 50
    expect(planLine.used).toBe(50)
    expect(planLine.limitValue).toBe(24)
    expect(planLine.limitUnit).toBe("usd")
    expect(planLine.usedValue).toBe(12)
  })

  it("renders usage + plan info", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400, bonusSpend: 100 },
            spendLimitUsage: { individualLimit: 5000, individualRemaining: 1000 },
            billingCycleEnd: Date.now(),
          }),
        }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({ planInfo: { planName: "pro plan" } }),
      }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBeTruthy()
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
  })

  it("appends Monthly when includedUsagePeriod is INCLUDED_USAGE_PERIOD_MONTHLY", async () => {
    const result = await probeCursorPlan({
      planName: "Ultra",
      includedUsagePeriod: "INCLUDED_USAGE_PERIOD_MONTHLY",
    })
    expect(result.plan).toBe("Ultra · Monthly")
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(result.lines.every((line) => !String(line.label).includes("Monthly"))).toBe(true)
  })

  it("leaves the plan unchanged when includedUsagePeriod is absent", async () => {
    const result = await probeCursorPlan({ planName: "Ultra" })
    expect(result.plan).toBe("Ultra")
  })

  it("leaves the plan unchanged for any other includedUsagePeriod", async () => {
    const result = await probeCursorPlan({
      planName: "Ultra",
      includedUsagePeriod: "INCLUDED_USAGE_PERIOD_QUARTERLY",
    })
    expect(result.plan).toBe("Ultra")
  })

  it("omits plan badge for blank plan names", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
          }),
        }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({ planInfo: { planName: "   " } }),
      }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBeFalsy()
  })

  it("uses pooled spend limits when individual values missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
            spendLimitUsage: { pooledLimit: 2000, pooledRemaining: 500 },
          }),
        }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({ planInfo: { planName: "pro plan" } }),
      }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "On-demand")).toBeTruthy()
  })

  it("throws on token expired", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({ status: 401, bodyText: "" })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Token expired")
  })

  it("throws on http errors", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({ status: 500, bodyText: "" })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("HTTP 500")
  })

  it("throws on usage request errors", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation(() => {
      throw new Error("boom")
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Usage request failed")
  })

  it("throws on parse errors", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: "not-json",
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Usage response invalid")
  })

  it("handles enterprise account with request-based usage", async () => {
    const ctx = makeCtx()

    // Build a JWT with a sub claim containing a user ID
    const jwtPayload = Buffer.from(
      JSON.stringify({ sub: "google-oauth2|user_abc123", exp: 9999999999 }),
      "utf8"
    )
      .toString("base64")
      .replace(/=+$/g, "")
    const accessToken = `a.${jwtPayload}.c`

    ctx.host.sqlite.query.mockReturnValue(
      JSON.stringify([{ value: accessToken }])
    )
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        // Enterprise returns no enabled/planUsage
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
            displayThreshold: 100,
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise", price: "Custom" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 422,
              numRequestsTotal: 422,
              numTokens: 171664819,
              maxRequestUsage: 500,
              maxTokenUsage: null,
            },
            startOfMonth: "2026-02-01T06:12:57.000Z",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Enterprise")
    const reqLine = result.lines.find((l) => l.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(422)
    expect(reqLine.limit).toBe(500)
    expect(reqLine.format).toEqual({ kind: "count", suffix: "requests" })
  })

  it("falls back to enterprise request-based usage when planUsage.limit is missing", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
            planUsage: {
              totalSpend: 1234,
              totalPercentUsed: 12,
            },
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 211,
              maxRequestUsage: 500,
            },
            startOfMonth: "2026-02-01T06:12:57.000Z",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Enterprise")
    const reqLine = result.lines.find((line) => line.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(211)
    expect(reqLine.limit).toBe(500)
  })

  it("falls back to REST usage for team-inferred account with percent-only and unavailable plan info", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: "1772556293029",
            billingCycleEnd: "1775234693029",
            planUsage: {
              totalPercentUsed: 35,
            },
            spendLimitUsage: {
              limitType: "team",
              pooledLimit: 5000,
            },
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return { status: 503, bodyText: "" }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 150,
              maxRequestUsage: 500,
            },
            startOfMonth: "2026-02-01T06:12:57.000Z",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const reqLine = result.lines.find((l) => l.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(150)
    expect(reqLine.limit).toBe(500)
    expect(reqLine.format).toEqual({ kind: "count", suffix: "requests" })
  })

  it("handles team account with request-based usage", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(
      JSON.stringify([{ value: accessToken }])
    )
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1772124774973",
            billingCycleEnd: "1772124774973",
            displayThreshold: 100,
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: {
              planName: "Team",
              includedAmountCents: 2000,
              price: "$40/mo",
              billingCycleEnd: "1773077797000",
            },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 39,
              numRequestsTotal: 39,
              numTokens: 12345,
              maxRequestUsage: 500,
              maxTokenUsage: null,
            },
            startOfMonth: "2026-02-09T17:36:37.000Z",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Team")
    const reqLine = result.lines.find((l) => l.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(39)
    expect(reqLine.limit).toBe(500)
    expect(reqLine.format).toEqual({ kind: "count", suffix: "requests" })
  })

  it("throws when enterprise REST usage API fails", async () => {
    const ctx = makeCtx()

    const jwtPayload = Buffer.from(
      JSON.stringify({ sub: "google-oauth2|user_abc123", exp: 9999999999 }),
      "utf8"
    )
      .toString("base64")
      .replace(/=+$/g, "")
    const accessToken = `a.${jwtPayload}.c`

    ctx.host.sqlite.query.mockReturnValue(
      JSON.stringify([{ value: accessToken }])
    )
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return { status: 500, bodyText: "" }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Enterprise usage data unavailable")
  })

  it("throws team request-based unavailable when REST usage API fails", async () => {
    const ctx = makeCtx()

    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(
      JSON.stringify([{ value: accessToken }])
    )
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1772124774973",
            billingCycleEnd: "1772124774973",
            displayThreshold: 100,
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Team" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return { status: 500, bodyText: "" }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Team request-based usage data unavailable")
  })

  it("throws team request-based unavailable when REST usage request throws", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1772124774973",
            billingCycleEnd: "1772124774973",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ planInfo: { planName: "Team" } }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        throw new Error("rest usage boom")
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Team request-based usage data unavailable")
  })

  it("falls back to REST request usage when plan info is unavailable", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1772124774973",
            billingCycleEnd: "1772124774973",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return { status: 503, bodyText: "" }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 31,
              maxRequestUsage: 500,
            },
            startOfMonth: "2026-02-09T17:36:37.000Z",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBeNull()
    const reqLine = result.lines.find((l) => l.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(31)
    expect(reqLine.limit).toBe(500)
  })

  it("surfaces request-based unavailable when plan info is unavailable and REST fallback fails", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1772124774973",
            billingCycleEnd: "1772124774973",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        throw new Error("plan info timeout")
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return { status: 500, bodyText: "" }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Cursor request-based usage data unavailable")
  })

  it("does not use request-based fallback for disabled team accounts", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    let restUsageCalled = false

    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: false,
            billingCycleStart: "1772124774973",
            billingCycleEnd: "1772124774973",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ planInfo: { planName: "Team" } }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        restUsageCalled = true
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": { numRequests: 1, maxRequestUsage: 500 },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("No active Cursor subscription.")
    expect(restUsageCalled).toBe(false)
  })

  it("still throws no subscription for non-enterprise accounts without planUsage", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ enabled: false }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ planInfo: { planName: "Pro" } }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("No active Cursor subscription.")
  })

  it("handles plan fetch failure gracefully", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 0, limit: 100 },
          }),
        }
      }
      // Plan fetch fails
      throw new Error("plan fail")
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
  })

  it("outputs Credits first when available", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
            spendLimitUsage: { individualLimit: 5000, individualRemaining: 1000 },
          }),
        }
      }
      if (String(opts.url).includes("GetCreditGrantsBalance")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            hasCreditGrants: true,
            totalCents: 10000,
            usedCents: 500,
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    
    // Credits should be first in the lines array
    expect(result.lines[0].label).toBe("Credits")
    expect(result.lines[1].label).toBe("Total usage")
    // On-demand should come after
    const onDemandIndex = result.lines.findIndex((l) => l.label === "On-demand")
    expect(onDemandIndex).toBeGreaterThan(1)
  })

  it("combines credit grants with Stripe customer balance for Credits line", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
          }),
        }
      }
      if (url.includes("GetCreditGrantsBalance")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            hasCreditGrants: true,
            totalCents: "1000000",
            usedCents: "264729",
          }),
        }
      }
      if (url.includes("/api/auth/stripe")) {
        expect(opts.headers.Cookie).toBe(
          "WorkosCursorSessionToken=user_abc123%3A%3A" + accessToken
        )
        return {
          status: 200,
          bodyText: JSON.stringify({
            customerBalance: -991544,
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const creditsLine = result.lines.find((line) => line.label === "Credits")

    expect(creditsLine).toBeTruthy()
    expect(creditsLine.used).toBeCloseTo(2647.29, 2)
    expect(creditsLine.limit).toBeCloseTo(19915.44, 2)
  })

  it("shows Credits line from Stripe balance when grants are unavailable", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
          }),
        }
      }
      if (url.includes("GetCreditGrantsBalance")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ hasCreditGrants: false }),
        }
      }
      if (url.includes("/api/auth/stripe")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            customerBalance: -50000,
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const creditsLine = result.lines.find((line) => line.label === "Credits")

    expect(result.lines[0].label).toBe("Credits")
    expect(creditsLine).toBeTruthy()
    expect(creditsLine.used).toBe(0)
    expect(creditsLine.limit).toBe(500)
  })

  it("accepts Stripe customer balance when returned as numeric string", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
          }),
        }
      }
      if (url.includes("GetCreditGrantsBalance")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ hasCreditGrants: false }),
        }
      }
      if (url.includes("/api/auth/stripe")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            customerBalance: "-50000",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const creditsLine = result.lines.find((line) => line.label === "Credits")

    expect(result.lines[0].label).toBe("Credits")
    expect(creditsLine).toBeTruthy()
    expect(creditsLine.used).toBe(0)
    expect(creditsLine.limit).toBe(500)
  })

  it("outputs Total usage first when Credits not available", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
          }),
        }
      }
      if (String(opts.url).includes("GetCreditGrantsBalance")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ hasCreditGrants: false }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    
    // Total usage should be first when Credits not available
    expect(result.lines[0].label).toBe("Total usage")
  })

  it("emits Auto usage and API usage percent lines when available", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleEnd: Date.now(),
            planUsage: {
              limit: 40000,
              remaining: 32000,
              totalPercentUsed: 20,
              autoPercentUsed: 12.5,
              apiPercentUsed: 7.5,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    const autoLine = result.lines.find((line) => line.label === "Auto usage")
    const apiLine = result.lines.find((line) => line.label === "API usage")

    expect(totalLine).toBeTruthy()
    expect(totalLine.used).toBe(20)
    expect(totalLine.format).toEqual({ kind: "percent" })
    expect(autoLine).toBeTruthy()
    expect(autoLine.used).toBe(12.5)
    expect(autoLine.format).toEqual({ kind: "percent" })
    expect(apiLine).toBeTruthy()
    expect(apiLine.used).toBe(7.5)
    expect(apiLine.format).toEqual({ kind: "percent" })
  })

  it("keeps the pool percent when included spend disagrees and labels that spend", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleEnd: "1775234693029",
            planUsage: {
              totalSpend: 5000,
              includedSpend: 5000,
              remaining: 15000,
              limit: 20000,
              totalPercentUsed: 12.5,
              autoPercentUsed: 4,
              apiPercentUsed: 80,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    const spendLine = result.lines.find((line) => line.label === "Included Spend")
    const spendPercent = (5000 / 20000) * 100

    expect(totalLine).toBeTruthy()
    expect(totalLine.format).toEqual({ kind: "percent" })
    expect(totalLine.used).toBe(12.5)
    expect(totalLine.used).not.toBe(spendPercent)
    expect(totalLine.limitValue).toBe(200)
    expect(totalLine.usedValue).toBe(50)
    expect(result.lines.find((line) => line.label === "Auto usage").used).toBe(4)
    expect(result.lines.find((line) => line.label === "API usage").used).toBe(80)
    expect(spendLine).toEqual({ type: "text", label: "Included Spend", value: "$50.00 of $200.00" })
  })

  it("labels included spend without bonus and keeps total spend on the meter", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleEnd: "1775234693029",
            planUsage: {
              totalSpend: 25000,
              includedSpend: 20000,
              bonusSpend: 5000,
              remaining: 20000,
              limit: 40000,
              totalPercentUsed: 12.5,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    const spendLine = result.lines.find((line) => line.label === "Included Spend")

    expect(totalLine.used).toBe(12.5)
    expect(totalLine.usedValue).toBe(250)
    expect(spendLine).toEqual({ type: "text", label: "Included Spend", value: "$200.00 of $400.00" })
  })

  it("uses included spend when total spend is missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleEnd: "1775234693029",
            planUsage: {
              includedSpend: 8000,
              remaining: 15000,
              limit: 20000,
              totalPercentUsed: 10,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    const spendLine = result.lines.find((line) => line.label === "Included Spend")

    expect(totalLine.used).toBe(10)
    expect(totalLine.usedValue).toBe(50)
    expect(spendLine).toEqual({ type: "text", label: "Included Spend", value: "$80.00 of $200.00" })
  })

  it("uses limit minus remaining when included spend is missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleEnd: "1775234693029",
            planUsage: {
              remaining: 12000,
              limit: 20000,
              totalPercentUsed: 12.5,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const spendLine = result.lines.find((line) => line.label === "Included Spend")

    expect(spendLine).toEqual({ type: "text", label: "Included Spend", value: "$80.00 of $200.00" })
  })

  it("omits included spend when included spend and remaining are both missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleEnd: "1775234693029",
            planUsage: {
              totalSpend: 5000,
              limit: 20000,
              totalPercentUsed: 12.5,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((line) => line.label === "Total usage")

    expect(totalLine.used).toBe(12.5)
    expect(totalLine.usedValue).toBe(50)
    expect(result.lines.find((line) => line.label === "Included Spend")).toBeUndefined()
  })

  it("falls back to computed percent when totalPercentUsed is not finite", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({
        enabled: true,
        planUsage: { limit: 2400, remaining: 1200, totalPercentUsed: Number.POSITIVE_INFINITY },
      }),
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((l) => l.label === "Total usage")
    expect(totalLine).toBeTruthy()
    expect(totalLine.used).toBe(50)
  })

  it("omits Auto usage and API usage when percent fields missing", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockReturnValue({
      status: 200,
      bodyText: JSON.stringify({
        enabled: true,
        planUsage: { limit: 40000, remaining: 32000, totalPercentUsed: 20 },
      }),
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(result.lines.find((line) => line.label === "Auto usage")).toBeUndefined()
    expect(result.lines.find((line) => line.label === "API usage")).toBeUndefined()
  })

  it("team account uses dollars format for Total usage", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
            spendLimitUsage: { limitType: "team", pooledLimit: 5000, pooledRemaining: 3000 },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const totalLine = result.lines.find((line) => line.label === "Total usage")
    expect(totalLine).toBeTruthy()
    expect(totalLine.format).toEqual({ kind: "dollars" })
    expect(totalLine.used).toBe(12)
  })

  it("refreshes token when expired and persists new access token", async () => {
    const ctx = makeCtx()

    const expiredPayload = Buffer.from(JSON.stringify({ exp: 1 }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const accessToken = `a.${expiredPayload}.c`

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: accessToken }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "refresh" }])
      }
      return JSON.stringify([])
    })

    const newPayload = Buffer.from(JSON.stringify({ exp: 9999999999 }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const newToken = `a.${newPayload}.c`

    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        return { status: 200, bodyText: JSON.stringify({ access_token: newToken }) }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({ enabled: true, planUsage: { totalSpend: 0, limit: 100 } }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(ctx.host.sqlite.exec).toHaveBeenCalled()
  })

  it("throws session expired when refresh requires logout and no access token exists", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "refresh" }])
      }
      return JSON.stringify([])
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        return { status: 200, bodyText: JSON.stringify({ shouldLogout: true }) }
      }
      return { status: 500, bodyText: "" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Session expired")
  })

  it("continues with existing access token when refresh fails", async () => {
    const ctx = makeCtx()

    const payload = Buffer.from(JSON.stringify({ exp: 1 }), "utf8")
      .toString("base64")
      .replace(/=+$/g, "")
    const accessToken = `a.${payload}.c`

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: accessToken }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) {
        return JSON.stringify([{ value: "refresh" }])
      }
      return JSON.stringify([])
    })

    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        // Force refresh to throw string error.
        return { status: 401, bodyText: JSON.stringify({ shouldLogout: true }) }
      }
      return {
        status: 200,
        bodyText: JSON.stringify({ enabled: true, planUsage: { totalSpend: 0, limit: 100 } }),
      }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).not.toThrow()
  })

  it("handles invalid sqlite JSON for access token when refresh token is available", async () => {
    const ctx = makeCtx()
    const refreshedToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })

    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) return "{}"
      if (String(sql).includes("cursorAuth/refreshToken")) return JSON.stringify([{ value: "refresh" }])
      return JSON.stringify([])
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        return { status: 200, bodyText: JSON.stringify({ access_token: refreshedToken }) }
      }
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return { status: 200, bodyText: JSON.stringify({ enabled: true, planUsage: { totalSpend: 0, limit: 100 } }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
  })

  it("throws not logged in when only refresh token exists but refresh returns no access token", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) return JSON.stringify([])
      if (String(sql).includes("cursorAuth/refreshToken")) return JSON.stringify([{ value: "refresh" }])
      return JSON.stringify([])
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("/oauth/token")) {
        return { status: 200, bodyText: JSON.stringify({}) }
      }
      return { status: 500, bodyText: "" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Not logged in")
  })

  it("throws token expired when usage remains unauthorized after refresh retry", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: makeJwt({ sub: "google-oauth2|u", exp: 9999999999 }) }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) return JSON.stringify([{ value: "refresh" }])
      return JSON.stringify([])
    })

    let usageCalls = 0
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        usageCalls += 1
        if (usageCalls === 1) return { status: 401, bodyText: "" }
        return { status: 403, bodyText: "" }
      }
      if (String(opts.url).includes("/oauth/token")) {
        return { status: 200, bodyText: JSON.stringify({ access_token: makeJwt({ sub: "google-oauth2|u", exp: 9999999999 }) }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Token expired")
  })

  it("throws usage request failed after refresh when retried usage request errors", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: makeJwt({ sub: "google-oauth2|u", exp: 9999999999 }) }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) return JSON.stringify([{ value: "refresh" }])
      return JSON.stringify([])
    })

    let usageCalls = 0
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        usageCalls += 1
        if (usageCalls === 1) return { status: 401, bodyText: "" }
        throw new Error("boom")
      }
      if (String(opts.url).includes("/oauth/token")) {
        return { status: 200, bodyText: JSON.stringify({ access_token: makeJwt({ sub: "google-oauth2|u", exp: 9999999999 }) }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Usage request failed after refresh")
  })

  it("throws enterprise unavailable when token payload has no sub", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return { status: 200, bodyText: JSON.stringify({ billingCycleStart: "1770539602363" }) }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return { status: 200, bodyText: JSON.stringify({ planInfo: { planName: "Enterprise" } }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Enterprise usage data unavailable")
  })

  it("supports enterprise JWT sub values without provider prefix", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 3,
              maxRequestUsage: 10,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBe("Enterprise")
    const reqLine = result.lines.find((l) => l.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(3)
    expect(reqLine.limit).toBe(10)
  })

  it("uses zero default for missing remaining and omits zero on-demand limits", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { limit: 2400 },
            spendLimitUsage: {},
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const planLine = result.lines.find((line) => line.label === "Total usage")
    expect(planLine).toBeTruthy()
    expect(planLine.used).toBe(100)
    expect(result.lines.find((line) => line.label === "On-demand")).toBeUndefined()
  })

  it("rethrows string errors from retry wrapper", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.util.retryOnceOnAuth = vi.fn(() => {
      throw "retry failed"
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("retry failed")
  })

  it("skips malformed credit grants payload and still returns total usage", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400 },
          }),
        }
      }
      if (String(opts.url).includes("GetCreditGrantsBalance")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            hasCreditGrants: true,
            totalCents: "oops",
            usedCents: "10",
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Credits")).toBeUndefined()
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
  })

  it("uses expired access token when refresh token is missing", async () => {
    const ctx = makeCtx()
    const expiredToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 1 })
    ctx.host.sqlite.query.mockImplementation((db, sql) => {
      if (String(sql).includes("cursorAuth/accessToken")) {
        return JSON.stringify([{ value: expiredToken }])
      }
      if (String(sql).includes("cursorAuth/refreshToken")) return JSON.stringify([])
      return JSON.stringify([])
    })
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 0, limit: 100 },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).not.toThrow()
  })

  it("throws enterprise unavailable when sub resolves to empty user id", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return { status: 200, bodyText: JSON.stringify({ billingCycleStart: "1770539602363" }) }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return { status: 200, bodyText: JSON.stringify({ planInfo: { planName: "Enterprise" } }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Enterprise usage data unavailable")
  })

  it("uses zero included requests when enterprise usage omits numRequests", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              maxRequestUsage: 10,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const reqLine = result.lines.find((line) => line.label === "Requests")
    expect(reqLine).toBeTruthy()
    expect(reqLine.used).toBe(0)
    expect(reqLine.limit).toBe(10)
  })

  it("throws enterprise unavailable when gpt-4 request limit is not positive", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 42,
              maxRequestUsage: 0,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Enterprise usage data unavailable")
  })

  it("omits enterprise plan label when formatter returns null", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.fmt.planLabel = vi.fn(() => null)
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            billingCycleStart: "1770539602363",
            billingCycleEnd: "1770539602363",
          }),
        }
      }
      if (String(opts.url).includes("GetPlanInfo")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            planInfo: { planName: "Enterprise" },
          }),
        }
      }
      if (String(opts.url).includes("cursor.com/api/usage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            "gpt-4": {
              numRequests: 3,
              maxRequestUsage: 10,
            },
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.plan).toBeNull()
    expect(result.lines.find((line) => line.label === "Requests")).toBeTruthy()
  })

  it("wraps non-string retry wrapper errors as usage request failure", async () => {
    const ctx = makeCtx()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: "token" }]))
    ctx.util.retryOnceOnAuth = vi.fn(() => {
      throw new Error("wrapper blew up")
    })

    const plugin = await loadPlugin()
    expect(() => plugin.probe(ctx)).toThrow("Usage request failed. Check your connection.")
  })

  it("adds Last 7 Days, charts, and per-model lines from filtered usage events", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    const now = Date.now()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(now - 20 * 24 * 60 * 60 * 1000),
            billingCycleEnd: String(now + 10 * 24 * 60 * 60 * 1000),
            planUsage: {
              totalSpend: 1200,
              limit: 2400,
              totalPercentUsed: 50,
              autoPercentUsed: 10,
              apiPercentUsed: 40,
            },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        expect(opts.method).toBe("POST")
        expect(opts.headers.Origin).toBe("https://cursor.com")
        expect(opts.headers.Cookie).toContain("WorkosCursorSessionToken=user_abc123%3A%3A")
        const body = JSON.parse(opts.bodyText)
        expect(body.page).toBe(1)
        expect(body.pageSize).toBe(1000)
        return usageEventsResponse(opts, [
          {
            timestamp: String(now - 2 * 24 * 60 * 60 * 1000),
            model: "claude-4.6-opus-high-thinking",
            chargedCents: 250,
            tokenUsage: { totalTokens: 12000, totalCents: 250 },
          },
          {
            timestamp: String(now - 3 * 24 * 60 * 60 * 1000),
            model: "composer-2",
            chargedCents: 100,
            tokenUsage: { totalTokens: 4000, totalCents: 100 },
          },
          {
            timestamp: String(now - 15 * 24 * 60 * 60 * 1000),
            model: "claude-4.6-sonnet-medium-thinking",
            chargedCents: 400,
            tokenUsage: { totalTokens: 20000, totalCents: 400 },
          },
        ])
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    const last7 = result.lines.find((line) => line.label === "Last 7 Days")
    const cycle = result.lines.find((line) => line.label === "Billing Cycle")
    const costChart = result.lines.find((line) => line.label === "Last 7 Days Cost")
    const tokenChart = result.lines.find((line) => line.label === "Last 7 Days Tokens")
    const opus = result.lines.find((line) => String(line.label).includes("opus"))
    const sonnet = result.lines.find((line) => String(line.label).includes("sonnet"))

    expect(last7?.value).toBe("$3.50 · 2 calls · 16K tokens")
    expect(cycle?.value).toBe("$7.50 · 3 calls · 36K tokens")
    expect(opus?.value).toBe("$2.50 · 1 calls · 12K tokens")
    expect(sonnet?.value).toBe("$4.00 · 1 calls · 20K tokens")
    expect(costChart?.type).toBe("barChart")
    expect(Array.isArray(costChart?.points)).toBe(true)
    expect(costChart.points.length).toBeGreaterThanOrEqual(7)
    expect(costChart.color).toBeUndefined()
    expect(tokenChart?.type).toBe("barChart")
    expect(tokenChart.color).toBeUndefined()
    expect(tokenChart.points.some((point) => point.value > 0)).toBe(true)
  })

  it("parses string cost fields from usage events", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    const now = Date.now()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(now - 2 * 24 * 60 * 60 * 1000),
            billingCycleEnd: String(now + 10 * 24 * 60 * 60 * 1000),
            planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        return usageEventsResponse(opts, [
          {
            timestamp: String(now - 60 * 60 * 1000),
            model: "composer-2",
            chargedCents: "175",
            tokenUsage: { totalTokens: "2500", totalCents: "175" },
          },
        ])
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Last 7 Days")?.value).toBe(
      "$1.75 · 1 calls · 2.5K tokens",
    )
  })

  it("marks event sample incomplete when pagination stops mid-fetch", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    const now = Date.now()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(now - 2 * 24 * 60 * 60 * 1000),
            billingCycleEnd: String(now + 10 * 24 * 60 * 60 * 1000),
            planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        const body = JSON.parse(opts.bodyText)
        if (body.page === 1) {
          const events = []
          for (let i = 0; i < body.pageSize; i++) {
            events.push({
              timestamp: String(now - 60 * 60 * 1000),
              model: "composer-2",
              chargedCents: 1,
              tokenUsage: { totalTokens: 10 },
            })
          }
          return {
            status: 200,
            bodyText: JSON.stringify({
              totalUsageEventsCount: 2 * body.pageSize + 50,
              usageEventsDisplay: events,
            }),
          }
        }
        return { status: 500, bodyText: JSON.stringify({ error: "boom" }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Last 7 Days")?.value).toBe(
      "$10.00 · 1000 calls · 10K tokens · partial",
    )
    expect(result.lines.find((line) => line.label === "Events Note")?.value).toBe(
      "Partial sample (incomplete fetch)",
    )
  })

  it("marks event sample incomplete when pagination hits the page cap", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    const now = Date.now()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(now - 2 * 24 * 60 * 60 * 1000),
            billingCycleEnd: String(now + 10 * 24 * 60 * 60 * 1000),
            planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        const body = JSON.parse(opts.bodyText)
        const events = []
        for (let i = 0; i < body.pageSize; i++) {
          events.push({
            timestamp: String(now - 60 * 60 * 1000),
            model: "composer-2",
            chargedCents: 1,
            tokenUsage: { totalTokens: 10 },
          })
        }
        return {
          status: 200,
          bodyText: JSON.stringify({
            totalUsageEventsCount: 50000,
            usageEventsDisplay: events,
            page: body.page,
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Last 7 Days")?.value).toContain("· partial")
    expect(result.lines.find((line) => line.label === "Events Note")?.value).toBe(
      "Partial sample (page cap)",
    )
    expect(
      ctx.host.http.request.mock.calls.filter(([opts]) => String(opts.url).includes("get-filtered-usage-events")),
    ).toHaveLength(10)
  })

  it("uses tokenUsage.totalCents when chargedCents is zero", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    const now = Date.now()
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(now - 2 * 24 * 60 * 60 * 1000),
            billingCycleEnd: String(now + 10 * 24 * 60 * 60 * 1000),
            planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        return usageEventsResponse(opts, [
          {
            timestamp: String(now - 60 * 60 * 1000),
            model: "composer-2",
            chargedCents: 0,
            tokenUsage: { totalTokens: 1000, totalCents: 250 },
          },
        ])
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Last 7 Days")?.value).toBe(
      "$2.50 · 1 calls · 1K tokens",
    )
  })

  it("keeps the main Cursor card when usage events are unavailable", async () => {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        return { status: 401, bodyText: JSON.stringify({ error: "not_authenticated" }) }
      }
      return { status: 200, bodyText: "{}" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)
    expect(result.lines.find((line) => line.label === "Total usage")).toBeTruthy()
    expect(result.lines.find((line) => line.label === "Last 7 Days")).toBeUndefined()
  })
})

describe("cursor usage event ranges", () => {
  const DAY = 24 * 60 * 60 * 1000
  const NOW = Date.parse("2026-11-25T12:00:00.000Z")
  const CYCLE_START = Date.parse("2026-11-16T07:30:00.000Z")

  beforeEach(() => {
    delete globalThis.__openusage_plugin
    vi.resetModules()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(eventsHandler) {
    const ctx = makeCtx()
    const accessToken = makeJwt({ sub: "google-oauth2|user_abc123", exp: 9999999999 })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: accessToken }]))
    const eventBodies = []
    const eventTimeouts = []
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(CYCLE_START),
            billingCycleEnd: String(CYCLE_START + 30 * DAY),
            planUsage: { totalSpend: 1200, limit: 2400, totalPercentUsed: 50 },
          }),
        }
      }
      if (url.includes("get-filtered-usage-events")) {
        eventBodies.push(JSON.parse(opts.bodyText))
        eventTimeouts.push(opts.timeoutMs)
        return eventsHandler(opts)
      }
      return { status: 200, bodyText: "{}" }
    })
    return { ctx, eventBodies, eventTimeouts }
  }

  const range = (start, end) => ({ startDate: String(Date.parse(start)), endDate: String(Date.parse(end)), page: 1, pageSize: 1000 })
  const todayEvent = {
    timestamp: String(Date.parse("2026-11-25T08:00:00.000Z")),
    model: "composer-2",
    chargedCents: 100,
    tokenUsage: { totalTokens: 1000 },
  }
  const lineValue = (result, label) => result.lines.find((line) => line.label === label)?.value

  it("fetches today, then closed days in 7-day ranges from 00:00 UTC of the window start day", async () => {
    const { ctx, eventBodies } = setup((opts) => usageEventsResponse(opts, []))

    const plugin = await loadPlugin()
    plugin.probe(ctx)

    expect(eventBodies).toEqual([
      range("2026-11-25T00:00:00.000Z", "2026-11-25T12:00:00.000Z"),
      range("2026-11-18T00:00:00.000Z", "2026-11-24T23:59:59.999Z"),
      range("2026-11-16T00:00:00.000Z", "2026-11-17T23:59:59.999Z"),
    ])
  })

  it("starts the newest range at now when now is exactly 00:00 UTC", async () => {
    vi.setSystemTime(Date.parse("2026-11-25T00:00:00.000Z"))
    const { ctx, eventBodies } = setup((opts) => usageEventsResponse(opts, []))

    const plugin = await loadPlugin()
    plugin.probe(ctx)

    expect(eventBodies.slice(0, 2)).toEqual([
      range("2026-11-25T00:00:00.000Z", "2026-11-25T00:00:00.000Z"),
      range("2026-11-18T00:00:00.000Z", "2026-11-24T23:59:59.999Z"),
    ])
  })

  it("stops at a failed range and marks the event sample incomplete", async () => {
    const failed = String(Date.parse("2026-11-18T00:00:00.000Z"))
    const { ctx, eventBodies } = setup((opts) =>
      JSON.parse(opts.bodyText).startDate === failed
        ? { status: 500, bodyText: JSON.stringify({ error: "boom" }) }
        : usageEventsResponse(opts, [todayEvent]))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies.map((body) => body.startDate)).toEqual([String(Date.parse("2026-11-25T00:00:00.000Z")), failed])
    expect(lineValue(result, "Last 7 Days")).toBe("$1.00 · 1 calls · 1K tokens · partial")
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("treats an empty object as an empty range, as the API answers ranges without events", async () => {
    const { ctx, eventBodies } = setup((opts) =>
      JSON.parse(opts.bodyText).startDate === String(Date.parse("2026-11-25T00:00:00.000Z"))
        ? { status: 200, bodyText: "{}" }
        : usageEventsResponse(opts, [{ ...todayEvent, timestamp: String(Date.parse("2026-11-20T08:00:00.000Z")) }]))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies).toHaveLength(3)
    expect(lineValue(result, "Last 7 Days")).toBe("$1.00 · 1 calls · 1K tokens")
    expect(lineValue(result, "Events Note")).toBeUndefined()
  })

  it("stops at a response whose usageEventsDisplay is not a list and marks the sample incomplete", async () => {
    const invalid = String(Date.parse("2026-11-18T00:00:00.000Z"))
    const { ctx, eventBodies } = setup((opts) =>
      JSON.parse(opts.bodyText).startDate === invalid
        ? { status: 200, bodyText: JSON.stringify({ usageEventsDisplay: "unexpected" }) }
        : usageEventsResponse(opts, [todayEvent]))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies).toHaveLength(2)
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("marks the sample incomplete when the total changes between pages", async () => {
    const { ctx, eventBodies } = setup((opts) => {
      const body = JSON.parse(opts.bodyText)
      const count = body.page === 1 ? 1000 : 500
      return {
        status: 200,
        bodyText: JSON.stringify({
          totalUsageEventsCount: body.page === 1 ? 1500 : 1501,
          usageEventsDisplay: Array.from({ length: count }, () => todayEvent),
        }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies.map((body) => body.page)).toEqual([1, 2])
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("marks the sample incomplete when a range returns more events than its total", async () => {
    const { ctx, eventBodies } = setup(() => ({
      status: 200,
      bodyText: JSON.stringify({ totalUsageEventsCount: 1, usageEventsDisplay: [todayEvent, todayEvent] }),
    }))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies).toHaveLength(1)
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("stops starting requests after the 15 s events deadline and caps each request timeout", async () => {
    const { ctx, eventBodies, eventTimeouts } = setup((opts) => {
      vi.setSystemTime(Date.now() + 8000)
      return usageEventsResponse(opts, [todayEvent])
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies).toHaveLength(2)
    expect(eventTimeouts).toEqual([15000, 7000])
    expect(lineValue(result, "Last 7 Days")).toContain("· partial")
    expect(lineValue(result, "Events Note")).toBe("Partial sample (time limit)")
  })

  it("applies the first page total to later pages", async () => {
    const { ctx, eventBodies } = setup((opts) => {
      const body = JSON.parse(opts.bodyText)
      return {
        status: 200,
        bodyText: JSON.stringify(body.page === 1
          ? { totalUsageEventsCount: 1400, usageEventsDisplay: Array.from({ length: 1000 }, () => todayEvent) }
          : { usageEventsDisplay: Array.from({ length: 500 }, () => todayEvent) }),
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies.map((body) => body.page)).toEqual([1, 2])
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it.each([
    ["an error object", JSON.stringify({ error: "boom" })],
    ["a list", JSON.stringify([])],
  ])("marks the sample incomplete when a range answers with %s", async (_name, bodyText) => {
    const second = String(Date.parse("2026-11-18T00:00:00.000Z"))
    const { ctx, eventBodies } = setup((opts) =>
      JSON.parse(opts.bodyText).startDate === second
        ? { status: 200, bodyText }
        : usageEventsResponse(opts, [todayEvent]))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies).toHaveLength(2)
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("marks the sample incomplete when a later page is an empty object", async () => {
    const { ctx, eventBodies } = setup((opts) => {
      const body = JSON.parse(opts.bodyText)
      return {
        status: 200,
        bodyText: body.page === 1
          ? JSON.stringify({ totalUsageEventsCount: 1500, usageEventsDisplay: Array.from({ length: 1000 }, () => todayEvent) })
          : "{}",
      }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies.map((body) => body.page)).toEqual([1, 2])
    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("caps the events deadline at 25 s after the probe start", async () => {
    const { ctx, eventTimeouts } = setup((opts) => usageEventsResponse(opts, [todayEvent]))
    const answer = ctx.host.http.request.getMockImplementation()
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) vi.setSystemTime(Date.now() + 20000)
      return answer(opts)
    })

    const plugin = await loadPlugin()
    plugin.probe(ctx)

    expect(eventTimeouts[0]).toBe(5000)
  })

  it("marks a short page below a known total as an incomplete fetch, not the page cap", async () => {
    const { ctx } = setup(() => ({
      status: 200,
      bodyText: JSON.stringify({ totalUsageEventsCount: 1500, usageEventsDisplay: Array.from({ length: 500 }, () => todayEvent) }),
    }))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("shows a time-limit note when the probe budget is spent before the first event request", async () => {
    const { ctx, eventBodies } = setup((opts) => usageEventsResponse(opts, [todayEvent]))
    const answer = ctx.host.http.request.getMockImplementation()
    ctx.host.http.request.mockImplementation((opts) => {
      if (String(opts.url).includes("GetCurrentPeriodUsage")) vi.setSystemTime(Date.now() + 30000)
      return answer(opts)
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(eventBodies).toHaveLength(0)
    expect(lineValue(result, "Last 7 Days")).toBeUndefined()
    expect(lineValue(result, "Events Note")).toBe("Partial sample (time limit)")
  })

  it("shows the time-limit note when a request fails after the events deadline", async () => {
    const { ctx } = setup(() => {
      vi.setSystemTime(Date.now() + 16000)
      throw new Error("request timed out")
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(lineValue(result, "Events Note")).toBe("Partial sample (time limit)")
  })

  it("shows the incomplete-fetch note for an empty page below a known total", async () => {
    const { ctx } = setup(() => ({
      status: 200,
      bodyText: JSON.stringify({ totalUsageEventsCount: 5, usageEventsDisplay: [] }),
    }))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })

  it("shows the time-limit note for an HTTP error returned after the events deadline", async () => {
    const { ctx } = setup(() => {
      vi.setSystemTime(Date.now() + 16000)
      return { status: 504, bodyText: "gateway timeout" }
    })

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(lineValue(result, "Events Note")).toBe("Partial sample (time limit)")
  })

  it("marks the sample incomplete when a page contains a non-object entry", async () => {
    const { ctx } = setup(() => ({
      status: 200,
      bodyText: JSON.stringify({ totalUsageEventsCount: 2, usageEventsDisplay: [todayEvent, null] }),
    }))

    const plugin = await loadPlugin()
    const result = plugin.probe(ctx)

    expect(lineValue(result, "Events Note")).toBe("Partial sample (incomplete fetch)")
  })
})

describe("cursor plan shape", () => {
  const cycleEndMs = Date.parse("2026-12-15T00:00:00.000Z")
  const legacyStartMs = Date.parse("2026-11-15T00:00:00.000Z")
  const unifiedStartMs = Date.parse("2026-12-08T00:00:00.000Z")
  const legacyPeriodMs = cycleEndMs - legacyStartMs
  const unifiedPeriodMs = cycleEndMs - unifiedStartMs
  const resetsAt = "2026-12-15T00:00:00.000Z"

  beforeEach(() => {
    delete globalThis.__openusage_plugin
    vi.resetModules()
  })

  function legacyUsage() {
    return {
      enabled: true,
      billingCycleStart: String(legacyStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: {
        limit: 40000,
        totalSpend: 23222,
        includedSpend: 20000,
        remaining: 20000,
        autoPercentUsed: 10,
        apiPercentUsed: 20,
        totalPercentUsed: 15.48,
      },
      spendLimitUsage: { limitType: "user" },
    }
  }

  function legacyLines() {
    const period = {
      resetsAt,
      periodDurationMs: legacyPeriodMs,
    }
    return [
      {
        type: "progress",
        label: "Total usage",
        used: 15.48,
        limit: 100,
        format: { kind: "percent" },
        ...period,
        limitValue: 400,
        limitUnit: "usd",
        usedValue: 232.22,
      },
      { type: "text", label: "Included Spend", value: "$200.00 of $400.00" },
      {
        type: "progress",
        label: "Auto usage",
        used: 10,
        limit: 100,
        format: { kind: "percent" },
        ...period,
      },
      {
        type: "progress",
        label: "API usage",
        used: 20,
        limit: 100,
        format: { kind: "percent" },
        ...period,
      },
    ]
  }

  async function probeShape(planBody, usage, extra) {
    const ctx = makeCtx()
    const token = makeJwt({ exp: 9999999999, sub: "auth0|fixture" })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: token }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (extra) {
        const custom = extra(url, opts)
        if (custom) return custom
      }
      if (url.includes("GetCurrentPeriodUsage")) {
        return { status: 200, bodyText: JSON.stringify(usage) }
      }
      if (url.includes("GetPlanInfo")) {
        return { status: 200, bodyText: JSON.stringify(planBody) }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    return { ctx, result: plugin.probe(ctx) }
  }

  function requested(ctx, name) {
    return ctx.host.http.request.mock.calls.some((call) => String(call[0].url).includes(name))
  }

  it("keeps today's lines for a measured legacy monthly account and skips unified endpoints", async () => {
    const { ctx, result } = await probeShape({
      planInfo: {
        planName: "Ultra",
        includedUsagePeriod: "INCLUDED_USAGE_PERIOD_MONTHLY",
        billingCycleEnd: String(cycleEndMs),
        price: "$200/mo",
        planOwner: "user",
      },
    }, legacyUsage())

    expect(result.plan).toBe("Ultra · Monthly")
    expect(result.lines).toEqual(legacyLines())
    expect(requested(ctx, "GetUserPrepaidBilling")).toBe(false)
    expect(requested(ctx, "GetHardLimit")).toBe(false)
  })

  it("shows one Weekly Pool, prepaid credit, and No limit on a unified account", async () => {
    const { ctx, result } = await probeShape({
      isMerged: true,
      planInfo: {
        planName: "Ultra",
        includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY",
        billingCycleEnd: String(cycleEndMs),
        price: "$200/mo",
        planOwner: "user",
      },
    }, {
      enabled: true,
      billingCycleStart: String(unifiedStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: {
        totalPercentUsed: 40,
        autoPercentUsed: 10,
        apiPercentUsed: 20,
      },
      spendLimitUsage: { limitType: "user" },
    }, (url) => {
      if (url.includes("GetUserPrepaidBilling")) {
        return {
          status: 200,
          bodyText: JSON.stringify({ fundedCents: 8000, availableCents: 3000 }),
        }
      }
      if (url.includes("GetHardLimit")) {
        return { status: 200, bodyText: JSON.stringify({ hardLimit: 2147483647 }) }
      }
      return null
    })

    expect(result.plan).toBe("Ultra · Weekly")
    expect(result.lines).toEqual([
      {
        type: "progress",
        label: "Weekly Pool",
        used: 40,
        limit: 100,
        format: { kind: "percent" },
        resetsAt,
        periodDurationMs: unifiedPeriodMs,
      },
      {
        type: "progress",
        label: "Prepaid Credit",
        used: 50,
        limit: 80,
        format: { kind: "dollars" },
      },
      { type: "text", label: "Additional Usage", value: "No limit" },
    ])
    expect(result.lines.some((line) => line.label === "Total usage" || line.label === "Auto usage" || line.label === "API usage" || line.label === "Included Spend")).toBe(false)
    expect(JSON.stringify(result)).not.toContain("2147483647")
    const prepaid = ctx.host.http.request.mock.calls.find((call) => String(call[0].url).includes("GetUserPrepaidBilling"))
    const hard = ctx.host.http.request.mock.calls.find((call) => String(call[0].url).includes("GetHardLimit"))
    expect(prepaid[0].method).toBe("POST")
    expect(prepaid[0].bodyText).toBe("{}")
    expect(hard[0].bodyText).toBe("{}")
  })

  it("shows additional usage as dollars spent against a finite hard limit", async () => {
    const { result } = await probeShape({
      isMerged: true,
      planInfo: {
        planName: "Ultra",
        includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY",
      },
    }, {
      enabled: true,
      billingCycleStart: String(unifiedStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: { totalPercentUsed: 40 },
      spendLimitUsage: { individualUsed: 2500, limitType: "user" },
    }, (url) => {
      if (url.includes("GetUserPrepaidBilling")) return { status: 200, bodyText: "{}" }
      if (url.includes("GetHardLimit")) {
        return { status: 200, bodyText: JSON.stringify({ hardLimit: 100 }) }
      }
      return null
    })

    expect(result.lines.find((line) => line.label === "Additional Usage")).toEqual({
      type: "progress",
      label: "Additional Usage",
      used: 25,
      limit: 100,
      format: { kind: "dollars" },
    })
  })

  it("shows Additional Usage Off when usage-based spend is disabled", async () => {
    const { result } = await probeShape({
      isMerged: true,
      planInfo: { planName: "Ultra", includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY" },
    }, {
      enabled: true,
      billingCycleStart: String(unifiedStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: { totalPercentUsed: 40 },
      spendLimitUsage: { individualUsed: 2500 },
    }, (url) => {
      if (url.includes("GetUserPrepaidBilling")) return { status: 200, bodyText: "{}" }
      if (url.includes("GetHardLimit")) {
        return { status: 200, bodyText: JSON.stringify({ noUsageBasedAllowed: true, hardLimit: 100 }) }
      }
      return null
    })

    expect(result.lines.find((line) => line.label === "Additional Usage")).toEqual({
      type: "text",
      label: "Additional Usage",
      value: "Off",
    })
  })

  it("keeps today's lines for an unrecognised period and warns once", async () => {
    const { ctx, result } = await probeShape({
      planInfo: {
        planName: "Ultra",
        includedUsagePeriod: "INCLUDED_USAGE_PERIOD_QUARTERLY",
        billingCycleEnd: String(cycleEndMs),
        price: "$200/mo",
        planOwner: "user",
      },
    }, legacyUsage())

    expect(result.plan).toBe("Ultra")
    expect(result.lines).toEqual(legacyLines())
    expect(requested(ctx, "GetUserPrepaidBilling")).toBe(false)
    expect(requested(ctx, "GetHardLimit")).toBe(false)
    expect(ctx.host.log.warn).toHaveBeenCalledTimes(1)
    expect(ctx.host.log.warn).toHaveBeenCalledWith(
      "unrecognised cursor plan shape: isMerged=absent includedUsagePeriod=INCLUDED_USAGE_PERIOD_QUARTERLY",
    )
  })

  it("still shows the weekly pool when prepaid billing fails", async () => {
    const { ctx, result } = await probeShape({
      isMerged: true,
      planInfo: { planName: "Ultra", includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY" },
    }, {
      enabled: true,
      billingCycleStart: String(unifiedStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: { totalPercentUsed: 40 },
    }, (url) => {
      if (url.includes("GetUserPrepaidBilling")) throw new Error("prepaid down")
      if (url.includes("GetHardLimit")) return { status: 200, bodyText: "{}" }
      return null
    })

    expect(result.lines.find((line) => line.label === "Weekly Pool").used).toBe(40)
    expect(result.lines.find((line) => line.label === "Prepaid Credit")).toBeUndefined()
    expect(ctx.host.log.warn).toHaveBeenCalled()
    expect(ctx.host.log.warn.mock.calls.some((call) => String(call[0]).toLowerCase().includes("prepaid"))).toBe(true)
  })

  it("classifies a failed GetPlanInfo with a cycle of at most 8 days as unified and keeps a monthly cycle on today's lines", async () => {
    const sevenDayUsage = {
      enabled: true,
      billingCycleStart: String(unifiedStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: { totalPercentUsed: 40 },
    }
    const planFailed = (url) => {
      if (url.includes("GetPlanInfo")) return { status: 500, bodyText: "" }
      return null
    }

    const { result: weekly } = await probeShape(null, sevenDayUsage, planFailed)
    expect(weekly.lines.find((line) => line.label === "Weekly Pool")).toEqual({
      type: "progress",
      label: "Weekly Pool",
      used: 40,
      limit: 100,
      format: { kind: "percent" },
      resetsAt,
      periodDurationMs: unifiedPeriodMs,
    })
    expect(weekly.lines.some((line) => line.label === "Total usage")).toBe(false)

    const { result: monthly } = await probeShape(null, legacyUsage(), planFailed)
    expect(monthly.lines).toEqual(legacyLines())
    expect(monthly.lines.some((line) => line.label === "Weekly Pool")).toBe(false)
  })

  it("keeps the request-based fallback when GetPlanInfo fails on a short cycle without totalPercentUsed", async () => {
    const ctx = makeCtx()
    const token = makeJwt({ exp: 9999999999, sub: "auth0|fixture" })
    ctx.host.sqlite.query.mockReturnValue(JSON.stringify([{ value: token }]))
    ctx.host.http.request.mockImplementation((opts) => {
      const url = String(opts.url)
      if (url.includes("GetPlanInfo")) return { status: 500, bodyText: "" }
      if (url.includes("GetCurrentPeriodUsage")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            enabled: true,
            billingCycleStart: String(unifiedStartMs),
            billingCycleEnd: String(cycleEndMs),
          }),
        }
      }
      return { status: 200, bodyText: "{}" }
    })
    const plugin = await loadPlugin()
    try {
      plugin.probe(ctx)
    } catch {
      // The REST fallback may report its own unavailability; only the path taken matters here.
    }
    expect(requested(ctx, "cursor.com/api/usage")).toBe(true)
  })

  it("uses prepaid spentThisMonthCents for additional usage and requests prepaid billing once", async () => {
    const { ctx, result } = await probeShape({
      isMerged: true,
      planInfo: { planName: "Ultra", includedUsagePeriod: "INCLUDED_USAGE_PERIOD_WEEKLY" },
    }, {
      enabled: true,
      billingCycleStart: String(unifiedStartMs),
      billingCycleEnd: String(cycleEndMs),
      planUsage: { totalPercentUsed: 40 },
    }, (url) => {
      if (url.includes("GetUserPrepaidBilling")) {
        return { status: 200, bodyText: JSON.stringify({ spentThisMonthCents: "350" }) }
      }
      if (url.includes("GetHardLimit")) {
        return { status: 200, bodyText: JSON.stringify({ hardLimit: 100 }) }
      }
      return null
    })

    expect(result.lines.find((line) => line.label === "Additional Usage")).toEqual({
      type: "progress",
      label: "Additional Usage",
      used: 3.5,
      limit: 100,
      format: { kind: "dollars" },
    })
    const prepaidCalls = ctx.host.http.request.mock.calls.filter((call) => (
      String(call[0].url).includes("GetUserPrepaidBilling")
    ))
    expect(prepaidCalls).toHaveLength(1)
  })
})
