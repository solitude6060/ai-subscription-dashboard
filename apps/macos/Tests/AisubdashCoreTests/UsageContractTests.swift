import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import AisubdashCore

final class UsageContractTests: XCTestCase {
    func testReadAndRefreshUseTheirOwnBoundedSessionTimeouts() {
        for timeout: TimeInterval in [12, 120] {
            let session = URLSessionUsageTransport.makeConfiguration(timeout: timeout)
            XCTAssertEqual(session.timeoutIntervalForRequest, timeout)
            XCTAssertEqual(session.timeoutIntervalForResource, timeout)
            let settings = session.connectionProxyDictionary ?? [:]
            for key in ["HTTPEnable", "HTTPSEnable", "SOCKSEnable", "ProxyAutoConfigEnable", "ProxyAutoDiscoveryEnable"] {
                XCTAssertEqual(settings[key] as? Int, 0, key)
            }
        }
    }

    func testDecodesEnabledProvidersJoinsExactIDsAndPreservesZeroAndDates() throws {
        let providersJSON = Data("""
        [
          {
            "providerId": "codex",
            "name": "Codex",
            "enabled": true,
            "lastRefreshAt": "2026-11-22T02:59:00Z",
            "lastError": null
          },
          {
            "providerId": "codex:work",
            "name": "Codex Work",
            "enabled": true,
            "lastRefreshAt": "2026-11-22T03:00:00.500Z",
            "lastError": "secret internal stack trace"
          },
          {
            "providerId": "disabled-provider",
            "name": "Disabled",
            "enabled": false,
            "lastError": null
          },
          {
            "providerId": "minimax",
            "name": "MiniMax",
            "enabled": true
          }
        ]
        """.utf8)

        let snapshotsJSON = Data("""
        [
          {
            "providerId": "codex",
            "startedAt": "2026-11-22T02:30:00.123Z",
            "raw": {
              "lines": [
                {
                  "type": "progress",
                  "label": "5h",
                  "used": 0,
                  "limit": 100,
                  "format": {
                    "kind": "percent"
                  },
                  "resetsAt": "2026-11-22T07:30:00Z"
                },
                {
                  "type": "progress",
                  "label": "Credits",
                  "used": 12.5,
                  "limit": 50,
                  "format": {
                    "kind": "usd"
                  }
                },
                {
                  "type": "progress",
                  "label": "Broken",
                  "used": "not-a-number"
                },
                {
                  "type": "badge",
                  "label": "Plan",
                  "text": "Pro"
                }
              ]
            }
          },
          {
            "providerId": "disabled-provider",
            "startedAt": "2026-11-22T02:30:00Z",
            "raw": {
              "lines": [
                {
                  "type": "progress",
                  "label": "5h",
                  "used": 50,
                  "limit": 100,
                  "format": {
                    "kind": "percent"
                  }
                }
              ]
            }
          },
          {
            "providerId": "minimax",
            "startedAt": "2026-11-22T02:45:00Z",
            "raw": {
              "quota": {
                "label": "Coding Plan",
                "used": 0,
                "limit": 300,
                "suffix": "prompts",
                "resetsAt": "2026-11-22T08:00:00.000Z",
                "format": "count"
              }
            }
          }
        ]
        """.utf8)

        let dashboard: UsageDashboard = try UsageContractDecoder.decode(
            providersData: providersJSON,
            snapshotsData: snapshotsJSON
        )

        XCTAssertEqual(dashboard.accounts.map(\.id), ["codex", "codex:work", "minimax"])

        let codex = dashboard.accounts[0]
        XCTAssertEqual(codex.name, "Codex")
        XCTAssertFalse(codex.refreshFailed)
        XCTAssertNotNil(codex.observedAt)
        XCTAssertEqual(codex.quotas.count, 2)
        XCTAssertEqual(codex.quotas[0].label, "5h")
        XCTAssertEqual(codex.quotas[0].used, 0)
        XCTAssertEqual(codex.quotas[0].limit, 100)
        XCTAssertEqual(codex.quotas[0].format, .percent)
        XCTAssertNotNil(codex.quotas[0].resetsAt)
        XCTAssertEqual(codex.quotas[1].label, "Credits")
        XCTAssertEqual(codex.quotas[1].used, 12.5)
        XCTAssertEqual(codex.quotas[1].limit, 50)
        XCTAssertEqual(codex.quotas[1].format, .usd)

        let codexWork = dashboard.accounts[1]
        XCTAssertTrue(codexWork.refreshFailed)
        XCTAssertNil(codexWork.observedAt)
        XCTAssertTrue(codexWork.quotas.isEmpty)

        let minimax = dashboard.accounts[2]
        XCTAssertFalse(minimax.refreshFailed)
        XCTAssertNotNil(minimax.observedAt)
        XCTAssertEqual(minimax.quotas.count, 1)
        XCTAssertEqual(minimax.quotas[0].used, 0)
        XCTAssertEqual(minimax.quotas[0].limit, 300)
        XCTAssertEqual(minimax.quotas[0].format, .count(suffix: "prompts"))
        XCTAssertNotNil(minimax.quotas[0].resetsAt)

        let secondDecode = try UsageContractDecoder.decode(
            providersData: providersJSON,
            snapshotsData: snapshotsJSON
        )
        XCTAssertEqual(dashboard.accounts.map(\.quotas), secondDecode.accounts.map(\.quotas))
    }

    func testObservedAtUsesSuccessfulRefreshTimeWhenSnapshotStartsAtWindowStart() throws {
        // MiniMax snapshots carry the quota window start as startedAt (minimax.ts readTimes).
        let providersJSON = Data("""
        [
          { "providerId": "minimax", "name": "MiniMax", "enabled": true,
            "lastRefreshAt": "2026-11-22T06:18:52.623Z" },
          { "providerId": "minimax:failed", "name": "MiniMax Failed", "enabled": true,
            "lastRefreshAt": "2026-11-22T06:18:52.623Z", "lastError": "Provider refresh failed" },
          { "providerId": "codex", "name": "Codex", "enabled": true,
            "lastRefreshAt": "2026-11-22T06:18:52.623Z" }
        ]
        """.utf8)
        let snapshotsJSON = Data("""
        [
          { "providerId": "minimax", "startedAt": "2026-11-22T05:00:00.000Z", "raw": { "lines": [] } },
          { "providerId": "minimax:failed", "startedAt": "2026-11-22T05:00:00.000Z", "raw": { "lines": [] } }
        ]
        """.utf8)

        let dashboard = try UsageContractDecoder.decode(providersData: providersJSON, snapshotsData: snapshotsJSON)
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

        XCTAssertEqual(dashboard.accounts[0].observedAt, iso.date(from: "2026-11-22T06:18:52.623Z"))
        // A failed refresh must not make the older snapshot look fresh.
        XCTAssertEqual(dashboard.accounts[1].observedAt, iso.date(from: "2026-11-22T05:00:00.000Z"))
        // Without a snapshot there is no reading to date.
        XCTAssertNil(dashboard.accounts[2].observedAt)
    }

    func testFailedRefreshDatesReadingByLastSuccessOrLaterSnapshot() throws {
        let providersJSON = Data("""
        [
          { "providerId": "minimax", "enabled": true, "lastError": "Provider refresh failed",
            "lastRefreshAt": "2026-11-22T06:30:00Z", "lastSuccessAt": "2026-11-22T06:18:00Z" },
          { "providerId": "codex", "enabled": true, "lastError": "Provider refresh failed",
            "lastRefreshAt": "2026-11-22T06:30:00Z", "lastSuccessAt": "2026-11-22T06:18:00Z" }
        ]
        """.utf8)
        let snapshotsJSON = Data("""
        [
          { "providerId": "minimax", "startedAt": "2026-11-22T05:00:00Z" },
          { "providerId": "codex", "startedAt": "2026-11-22T06:20:00Z" }
        ]
        """.utf8)
        let dashboard = try UsageContractDecoder.decode(providersData: providersJSON, snapshotsData: snapshotsJSON)
        let iso = ISO8601DateFormatter()

        XCTAssertEqual(dashboard.accounts[0].observedAt, iso.date(from: "2026-11-22T06:18:00Z"))
        XCTAssertEqual(dashboard.accounts[1].observedAt, iso.date(from: "2026-11-22T06:20:00Z"))
        XCTAssertTrue(dashboard.accounts.allSatisfy(\.refreshFailed))
    }

    func testMixedSnapshotsDisabledProvidersAndZeroVersusMissing() throws {
        let providersJSON = Data("""
        [
          {
            "providerId": "claude",
            "name": "Claude",
            "enabled": true,
            "lastError": ""
          },
          {
            "providerId": "claude:personal",
            "name": "Claude Personal",
            "enabled": true
          },
          {
            "providerId": "cursor",
            "name": "Cursor",
            "enabled": false
          }
        ]
        """.utf8)

        let snapshotsJSON = Data("""
        [
          {
            "providerId": "claude",
            "startedAt": "2026-11-22T03:00:00Z",
            "raw": {
              "lines": [
                {
                  "type": "progress",
                  "label": "Session",
                  "used": 0,
                  "limit": 100,
                  "format": {
                    "kind": "percent"
                  }
                }
              ]
            }
          },
          {
            "providerId": "cursor",
            "startedAt": "2026-11-22T03:00:00Z",
            "raw": {
              "lines": [
                {
                  "type": "progress",
                  "label": "Fast",
                  "used": 10,
                  "limit": 500,
                  "format": {
                    "kind": "count",
                    "suffix": "requests"
                  }
                }
              ]
            }
          },
          {
            "providerId": "orphan",
            "startedAt": "2026-11-22T03:00:00Z",
            "raw": {
              "lines": []
            }
          }
        ]
        """.utf8)

        let dashboard = try UsageContractDecoder.decode(
            providersData: providersJSON,
            snapshotsData: snapshotsJSON
        )

        XCTAssertEqual(dashboard.accounts.map(\.id), ["claude", "claude:personal"])
        XCTAssertFalse(dashboard.accounts[0].refreshFailed)
        XCTAssertEqual(dashboard.accounts[0].quotas.first?.used, 0)
        XCTAssertNotNil(dashboard.accounts[0].observedAt)

        // Missing snapshot must not invent a zero quota or observation timestamp.
        XCTAssertTrue(dashboard.accounts[1].quotas.isEmpty)
        XCTAssertNil(dashboard.accounts[1].observedAt)
    }

    func testSplitsTextAndBadgeLinesLikeTheWebCard() throws {
        let providers = Data("""
        [
          { "providerId": "colab", "name": "Google Colab", "enabled": true },
          { "providerId": "codex", "name": "Codex", "enabled": true }
        ]
        """.utf8)
        let snapshots = Data("""
        [
          {
            "providerId": "colab",
            "startedAt": "2026-11-25T02:30:00Z",
            "raw": {
              "lines": [
                { "type": "text", "label": "", "value": "no label" },
                { "type": "text", "label": "No value" },
                { "type": "text", "label": "Numeric", "value": 3 },
                { "type": "badge", "label": "Plan", "text": "Pro" },
                { "type": "text", "label": "Balance", "value": "341.98 compute units" },
                { "type": "text", "label": "Usage Rate", "value": "0.00 units/hr" },
                { "type": "text", "label": "Active Sessions", "value": "0" },
                { "type": "text", "label": "Fourth", "value": "4" }
              ]
            }
          },
          {
            "providerId": "codex",
            "startedAt": "2026-11-25T02:30:00Z",
            "raw": {
              "lines": [
                { "type": "progress", "label": "Session", "used": 84, "limit": 100 },
                { "type": "badge", "label": "Status", "text": "Active" },
                { "type": "text", "label": "Rate Limit Resets", "value": "2 available" },
                { "type": "badge", "label": "Reset Credit", "expiresAt": "2026-12-12T20:23:03.000Z", "tone": "soon" },
                { "type": "text", "label": "Today", "value": "$0.15 · 999K tokens" },
                { "type": "barChart", "label": "Usage Trend", "points": [{ "label": "Mon", "value": 1 }] },
                { "type": "badge", "label": "Pay as you go", "text": "Disabled" },
                { "type": "badge", "label": "No fields", "expiresAt": "soon" },
                { "type": "text", "label": "gpt-6.2-sol", "value": "55.2%" }
              ]
            }
          }
        ]
        """.utf8)

        let accounts = try UsageContractDecoder.decode(providersData: providers, snapshotsData: snapshots).accounts

        // Shown directly on the web card: Status and Account badges, Today and Included Spend text.
        XCTAssertTrue(accounts[0].details.isEmpty)
        XCTAssertEqual(
            accounts[0].moreDetails.map(\.label), ["Plan", "Balance", "Usage Rate", "Active Sessions", "Fourth"]
        )
        XCTAssertEqual(accounts[0].moreDetails.map(\.value), ["Pro", "341.98 compute units", "0.00 units/hr", "0", "4"])

        let codex = accounts[1]
        XCTAssertEqual(codex.quotas.map(\.label), ["Session"])
        XCTAssertEqual(codex.details.map(\.label), ["Status", "Today"])
        XCTAssertEqual(codex.details.map(\.value), ["Active", "$0.15 · 999K tokens"])
        XCTAssertEqual(
            codex.moreDetails.map(\.label),
            ["Rate Limit Resets", "Reset Credit", "Pay as you go", "No fields", "gpt-6.2-sol"]
        )
        XCTAssertEqual(codex.moreDetails.map(\.value), ["2 available", nil, "Disabled", nil, "55.2%"])
        let credit = codex.moreDetails.first { $0.label == "Reset Credit" }
        XCTAssertEqual(credit?.expiresAt, ISO8601DateFormatter().date(from: "2026-12-12T20:23:03Z"))
        XCTAssertEqual(credit?.tone, "soon")
        let fieldless = codex.moreDetails.first { $0.label == "No fields" }
        XCTAssertNotNil(fieldless)
        XCTAssertNil(fieldless?.expiresAt)
        XCTAssertEqual(Set((codex.details + codex.moreDetails).map(\.id)).count, 7)
    }

    func testShowsEveryDetailOfASnapshotWithAtMostThreeLines() throws {
        let providers = Data("""
        [
          { "providerId": "colab", "name": "Google Colab", "enabled": true },
          { "providerId": "codex", "name": "Codex", "enabled": true }
        ]
        """.utf8)
        let snapshots = Data("""
        [
          {
            "providerId": "colab",
            "startedAt": "2026-11-25T02:30:00Z",
            "raw": {
              "lines": [
                { "type": "text", "label": "Balance", "value": "341.98 compute units" },
                { "type": "text", "label": "Usage Rate", "value": "0.00 units/hr" },
                { "type": "text", "label": "Active Sessions", "value": "0" }
              ]
            }
          },
          {
            "providerId": "codex",
            "startedAt": "2026-11-25T02:30:00Z",
            "raw": {
              "lines": [
                { "type": "progress", "label": "5h", "used": 10, "limit": 100 },
                { "type": "text", "label": "Yesterday", "value": "$1.00" }
              ]
            }
          }
        ]
        """.utf8)

        let accounts = try UsageContractDecoder.decode(providersData: providers, snapshotsData: snapshots).accounts

        XCTAssertEqual(accounts[0].details.map(\.label), ["Balance", "Usage Rate", "Active Sessions"])
        XCTAssertTrue(accounts[0].moreDetails.isEmpty)
        XCTAssertEqual(accounts[1].quotas.map(\.label), ["5h"])
        XCTAssertEqual(accounts[1].details.map(\.label), ["Yesterday"])
        XCTAssertTrue(accounts[1].moreDetails.isEmpty)
    }

    func testSplitCountsRawLinesMatchesExactLabelsAndKeepsRepeatedLabelsApart() throws {
        let providers = Data("""
        [
          { "providerId": "grok", "name": "Grok", "enabled": true },
          { "providerId": "cursor", "name": "Cursor", "enabled": true }
        ]
        """.utf8)
        let snapshots = Data("""
        [
          {
            "providerId": "grok",
            "raw": {
              "lines": [
                { "type": "progress", "label": "Weekly", "used": 1, "limit": 100 },
                { "type": "barChart", "label": "Usage Trend", "points": [] },
                { "type": "text", "label": "Yesterday", "value": "$2.13" },
                { "type": "text", "label": "Included Spend", "value": "$5 of $10" }
              ]
            }
          },
          {
            "providerId": "cursor",
            "raw": {
              "lines": [
                { "type": "progress", "label": "Total usage", "used": 4, "limit": 100 },
                { "type": "text", "label": "Today ", "value": "$1.00" },
                { "type": "badge", "label": "Status ", "text": "Active" },
                { "type": "text", "label": "grok-bot-default", "value": "$42.72" },
                { "type": "text", "label": "grok-bot-default", "value": "$71.02" }
              ]
            }
          }
        ]
        """.utf8)

        let accounts = try UsageContractDecoder.decode(providersData: providers, snapshotsData: snapshots).accounts

        // Four raw lines, two of them values: the web card still splits.
        XCTAssertEqual(accounts[0].details.map(\.label), ["Included Spend"])
        XCTAssertEqual(accounts[0].moreDetails.map(\.label), ["Yesterday"])
        // The web matches the label exactly, so "Today " is not a summary line.
        XCTAssertTrue(accounts[1].details.isEmpty)
        XCTAssertEqual(
            accounts[1].moreDetails.map(\.label), ["Today", "Status", "grok-bot-default", "grok-bot-default"]
        )
        XCTAssertEqual(Set(accounts[1].moreDetails.map(\.id)).count, 4)
    }

    func testGroupedAccountsLeaveAccountBadgesOutOfTheLineCountOnly() throws {
        let providers = Data("""
        [
          { "providerId": "antigravity:a", "name": "Antigravity · a", "enabled": true },
          { "providerId": "antigravity:b", "name": "Antigravity · b", "enabled": true },
          { "providerId": "zai", "name": "Z.ai", "enabled": true },
          { "providerId": "zai:spare", "name": "Z.ai · spare", "enabled": true },
          { "providerId": "zai:empty", "name": "Z.ai · empty", "enabled": true },
          { "providerId": "zai:off", "name": "Z.ai · off", "enabled": false },
          { "providerId": "kimi", "name": "Kimi", "enabled": true },
          { "providerId": "kimi:quota", "name": "Kimi · quota", "enabled": true },
          { "providerId": "copilot", "name": "Copilot", "enabled": true },
          { "providerId": "copilot:none", "name": "Copilot · none", "enabled": true }
        ]
        """.utf8)
        let lines = """
        [
          { "type": "badge", "label": "Account", "text": "someone" },
          { "type": "progress", "label": "Session", "used": 0, "limit": 100 },
          { "type": "progress", "label": "Weekly", "used": 1, "limit": 100 },
          { "type": "text", "label": "Foo", "value": "1" }
        ]
        """
        let snapshots = Data("""
        [
          { "providerId": "antigravity:a", "raw": { "lines": \(lines) } },
          { "providerId": "antigravity:b", "raw": { "lines": \(lines) } },
          { "providerId": "zai", "raw": { "lines": \(lines) } },
          { "providerId": "zai:empty", "raw": {} },
          { "providerId": "zai:off", "raw": { "lines": \(lines) } },
          { "providerId": "kimi", "raw": { "lines": \(lines) } },
          { "providerId": "kimi:quota", "raw": { "quota": { "used": 1, "limit": 100 } } },
          { "providerId": "copilot", "raw": { "lines": \(lines) } },
          { "providerId": "copilot:none", "raw": { "lines": [] } }
        ]
        """.utf8)

        let accounts = try UsageContractDecoder.decode(providersData: providers, snapshotsData: snapshots).accounts

        // Two Antigravity accounts share a web card. Each column leaves the Account badge out of the
        // split, so three lines show directly, and shows the badge text as its heading.
        for grouped in accounts.prefix(2) {
            XCTAssertEqual(grouped.details.map(\.label), ["Account", "Foo"])
            XCTAssertEqual(grouped.details.first?.value, "someone")
            XCTAssertTrue(grouped.moreDetails.isEmpty)
        }
        // Z.ai has one enabled account with card lines (zai:spare has no snapshot, zai:empty no lines,
        // zai:off is disabled), so its card counts the badge and splits four lines.
        XCTAssertEqual(accounts[2].details.map(\.label), ["Account"])
        XCTAssertEqual(accounts[2].moreDetails.map(\.label), ["Foo"])
        // A sibling with only a quota also shares the web card.
        let kimi = accounts.first { $0.id == "kimi" }
        XCTAssertEqual(kimi?.details.map(\.label), ["Account", "Foo"])
        XCTAssertEqual(kimi?.moreDetails.isEmpty, true)
        // So does a sibling whose snapshot has an empty lines array.
        let copilot = accounts.first { $0.id == "copilot" }
        XCTAssertEqual(copilot?.details.map(\.label), ["Account", "Foo"])
        XCTAssertEqual(copilot?.moreDetails.isEmpty, true)
    }

    func testDecodesPlanAndRegionOfAQuotaSnapshotAndFlagsBadges() throws {
        let providers = Data("""
        [
          { "providerId": "minimax", "name": "MiniMax", "enabled": true },
          { "providerId": "codex:work", "name": "Codex · work", "enabled": true }
        ]
        """.utf8)
        let snapshots = Data("""
        [
          {
            "providerId": "minimax",
            "raw": {
              "planName": "Pro (GLOBAL)",
              "region": "GLOBAL",
              "quota": { "used": 10, "limit": 100, "format": "count", "suffix": "prompts" }
            }
          },
          {
            "providerId": "codex:work",
            "raw": { "lines": [{ "type": "badge", "label": "Status", "text": "No usage data" }] }
          }
        ]
        """.utf8)

        let accounts = try UsageContractDecoder.decode(providersData: providers, snapshotsData: snapshots).accounts

        // As linesFromRaw builds them on the web card.
        XCTAssertEqual(accounts[0].quotas.map(\.label), ["Usage"])
        XCTAssertEqual(accounts[0].details.map(\.label), ["Plan", "Region"])
        XCTAssertEqual(accounts[0].details.map(\.value), ["Pro (GLOBAL)", "GLOBAL"])
        XCTAssertEqual(accounts[0].details.map(\.isBadge), [false, false])
        // A placeholder badge is shown but is not a reading.
        XCTAssertEqual(accounts[1].details.map(\.isBadge), [true])
        XCTAssertEqual(accounts[1].valueCount, 0)
        XCTAssertFalse(accounts[1].hasReading)
    }

    func testDecodesUsageAsEmittedByTheBunAPI() throws {
        let providers = Data("""
        [
          {
            "providerId": "codex:work",
            "name": "Codex Work",
            "enabled": true
          },
          {
            "providerId": "minimax",
            "name": "MiniMax",
            "enabled": true
          }
        ]
        """.utf8)
        let snapshots = Data("""
        [
          {
            "id": "snapshot-1",
            "providerId": "codex:work",
            "startedAt": "2026-11-22T02:30:00.123Z",
            "tool": "OpenUsage Plugin Snapshot",
            "source": "api",
            "raw": {
              "lines": [
                {
                  "type": "progress",
                  "label": "Session",
                  "used": "0",
                  "limit": "100"
                },
                {
                  "type": "progress",
                  "label": "Weekly",
                  "used": 25,
                  "limit": 100,
                  "format": {
                    "kind": "percent"
                  }
                },
                {
                  "type": "progress",
                  "label": "Weekly",
                  "used": 40,
                  "limit": 100,
                  "format": {
                    "kind": "percent"
                  }
                },
                {
                  "type": "progress",
                  "label": "Weekly#2",
                  "used": 5,
                  "limit": 100
                },
                {
                  "type": "progress",
                  "label": "Invalid",
                  "used": 3,
                  "limit": 0
                }
              ]
            }
          },
          {
            "id": "snapshot-2",
            "providerId": "minimax",
            "startedAt": "2026-11-22T02:30:00Z",
            "raw": {
              "quota": {
                "used": 2,
                "limit": 100,
                "format": "count",
                "suffix": "prompts"
              }
            }
          }
        ]
        """.utf8)
        let accounts = try UsageContractDecoder.decode(
            providersData: providers, snapshotsData: snapshots
        ).accounts

        let quotas = accounts[0].quotas
        XCTAssertEqual(quotas.map(\.used), [0, 25, 40, 5])
        XCTAssertEqual(quotas.first?.format, .percent)
        XCTAssertEqual(Set(quotas.map(\.id)).count, 4)
        XCTAssertEqual(accounts[1].quotas.first?.format, .count(suffix: "prompts"))
    }

    func testUsageClientLoadAndRefreshLocalWithMockTransport() async throws {
        let providersData = Data("""
        [
          {
            "providerId": "codex",
            "name": "Codex",
            "enabled": true
          }
        ]
        """.utf8)
        let snapshotsData = Data("""
        [
          {
            "providerId": "codex",
            "startedAt": "2026-11-22T03:05:00Z",
            "raw": {
              "lines": [
                {
                  "type": "progress",
                  "label": "Requests",
                  "used": 0,
                  "limit": 200,
                  "format": {
                    "kind": "count",
                    "suffix": "req"
                  }
                }
              ]
            }
          }
        ]
        """.utf8)
        let refreshData = Data("""
        {
          "ok": true,
          "results": [
            {
              "providerId": "codex",
              "ok": true
            },
            {
              "providerId": "codex:work",
              "ok": false
            },
            {
              "providerId": "minimax",
              "ok": false
            }
          ]
        }
        """.utf8)

        let transport = MockUsageTransport { request in
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(request.cachePolicy, .reloadIgnoringLocalCacheData)
            XCTAssertFalse(request.httpShouldHandleCookies)

            switch (request.httpMethod, url.path) {
            case ("GET", "/api/providers"):
                XCTAssertEqual(request.timeoutInterval, 12)
                return (providersData, HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            case ("GET", "/api/usage/latest-snapshots"):
                XCTAssertEqual(request.timeoutInterval, 12)
                return (snapshotsData, HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            case ("POST", "/api/providers/refresh"):
                XCTAssertEqual(url.absoluteString, "http://127.0.0.1:6736/api/providers/refresh")
                XCTAssertEqual(request.timeoutInterval, 120)
                return (refreshData, HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            default:
                XCTFail("Unexpected request: \(request.httpMethod ?? "") \(url.absoluteString)")
                throw UsageClientError.invalidResponse
            }
        }

        let client = UsageClient(transport: transport)
        let endpoint = try XCTUnwrap(UsageEndpoint(tailscale: "https://server.my-tailnet.ts.net:8443"))
        let dashboard = try await client.load(endpoint)
        XCTAssertEqual(dashboard.accounts.count, 1)
        XCTAssertEqual(dashboard.accounts[0].quotas.first?.format, .count(suffix: "req"))

        let failedCount = try await client.refreshLocal()
        XCTAssertEqual(failedCount, 2)
    }

    func testUsageClientThrowsHighLevelErrorOnHTTPFailure() async throws {
        let transport = MockUsageTransport { request in
            let url = try XCTUnwrap(request.url)
            return (Data(), HTTPURLResponse(url: url, statusCode: 503, httpVersion: nil, headerFields: nil)!)
        }

        let client = UsageClient(transport: transport)
        do {
            _ = try await client.refreshLocal()
            XCTFail("Expected HTTP error")
        } catch let error as UsageClientError {
            XCTAssertEqual(error, .httpError(statusCode: 503))
        }
    }
}

private final class MockUsageTransport: UsageTransport, @unchecked Sendable {
    private let handler: @Sendable (URLRequest) throws -> (Data, HTTPURLResponse)

    init(handler: @escaping @Sendable (URLRequest) throws -> (Data, HTTPURLResponse)) {
        self.handler = handler
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        try handler(request)
    }
}
