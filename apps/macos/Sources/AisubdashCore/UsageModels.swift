import Foundation

public enum UsageQuotaFormat: Hashable, Sendable {
    case count(suffix: String?)
    case percent
    case usd
}

public struct UsageQuota: Hashable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let used: Double
    public let limit: Double
    public let format: UsageQuotaFormat
    public let resetsAt: Date?

    public init(
        id: String,
        label: String,
        used: Double,
        limit: Double,
        format: UsageQuotaFormat,
        resetsAt: Date? = nil
    ) {
        self.id = id
        self.label = label
        self.used = used
        self.limit = limit
        self.format = format
        self.resetsAt = resetsAt
    }

    public static func providerID(fromID id: String) -> String? {
        var bytes = Array(id.utf8)[...]
        guard let providerID = readIDField(from: &bytes),
              readIDField(from: &bytes) != nil,
              bytes.first == 0x3A,
              positiveDecimal(bytes.dropFirst()) != nil
        else {
            return nil
        }
        return providerID
    }

    private static func readIDField(from bytes: inout ArraySlice<UInt8>) -> String? {
        guard let separator = bytes.firstIndex(of: 0x3A),
              let byteCount = positiveDecimal(bytes[..<separator])
        else {
            return nil
        }
        let payload = bytes[bytes.index(after: separator)...]
        guard byteCount <= payload.count,
              let field = String(bytes: payload.prefix(byteCount), encoding: .utf8)
        else {
            return nil
        }
        bytes = payload.dropFirst(byteCount)
        return field
    }

    private static func positiveDecimal(_ bytes: ArraySlice<UInt8>) -> Int? {
        guard let first = bytes.first, (0x31...0x39).contains(first),
              bytes.allSatisfy({ (0x30...0x39).contains($0) })
        else {
            return nil
        }
        return Int(String(decoding: bytes, as: UTF8.self))
    }
}

/// A snapshot text or badge line: a value without a limit, such as a credit balance, or an expiry.
public struct UsageDetail: Hashable, Sendable, Identifiable {
    public let id: String
    public let label: String
    public let value: String?
    public let expiresAt: Date?
    public let tone: String?
    public let isBadge: Bool

    public init(
        id: String,
        label: String,
        value: String? = nil,
        expiresAt: Date? = nil,
        tone: String? = nil,
        isBadge: Bool = false
    ) {
        self.id = id
        self.label = label
        self.value = value
        self.expiresAt = expiresAt
        self.tone = tone
        self.isBadge = isBadge
    }
}

public struct UsageAccount: Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let quotas: [UsageQuota]
    public let details: [UsageDetail]
    /// Lines the web card shows behind Show Details.
    public let moreDetails: [UsageDetail]
    public let observedAt: Date?
    public let refreshFailed: Bool

    public init(
        id: String,
        name: String,
        quotas: [UsageQuota],
        details: [UsageDetail] = [],
        moreDetails: [UsageDetail] = [],
        observedAt: Date? = nil,
        refreshFailed: Bool = false
    ) {
        self.id = id
        self.name = name
        self.quotas = quotas
        self.details = details
        self.moreDetails = moreDetails
        self.observedAt = observedAt
        self.refreshFailed = refreshFailed
    }

    /// Values other than badges. Plugins add a badge such as "Status: No usage data" when they
    /// have nothing to report, so badges are shown but do not count as a reading.
    public var valueCount: Int {
        (details + moreDetails).filter { !$0.isBadge }.count
    }

    /// True when the account reports a quota or a value.
    public var hasReading: Bool {
        !quotas.isEmpty || valueCount > 0
    }
}

public struct UsageDashboard: Hashable, Sendable {
    public let accounts: [UsageAccount]

    public init(accounts: [UsageAccount]) {
        self.accounts = accounts
    }
}

public enum UsageClientError: Error, Sendable, Equatable {
    case invalidResponse
    case httpError(statusCode: Int)
    case decodingFailed
    case networkError
}

enum UsageContractDecoder {
    static func decode(providersData: Data, snapshotsData: Data) throws -> UsageDashboard {
        let providersRoot: JSONValue
        let snapshotsRoot: JSONValue
        do {
            providersRoot = try JSONDecoder().decode(JSONValue.self, from: providersData)
            snapshotsRoot = try JSONDecoder().decode(JSONValue.self, from: snapshotsData)
        } catch {
            throw UsageClientError.decodingFailed
        }

        guard case .array(let providerItems) = providersRoot,
              case .array(let snapshotItems) = snapshotsRoot
        else {
            throw UsageClientError.decodingFailed
        }

        var snapshotsByProviderId: [String: [String: JSONValue]] = [:]
        for item in snapshotItems {
            guard case .object(let obj) = item,
                  let providerId = nonEmptyString(obj["providerId"])
            else {
                continue
            }
            snapshotsByProviderId[providerId] = obj
        }

        // The web gives the enabled accounts of one provider that have card lines a shared card. Each
        // column leaves its Account badge out of the split and shows it as the heading
        // (AccountColumn in dashboard-page.tsx).
        var cardAccountsPerProvider: [String: Int] = [:]
        for item in providerItems {
            guard case .object(let obj) = item,
                  let providerId = nonEmptyString(obj["providerId"]),
                  case .bool(true) = obj["enabled"],
                  let snapshot = snapshotsByProviderId[providerId],
                  hasCardLines(snapshot)
            else {
                continue
            }
            cardAccountsPerProvider[baseProviderID(providerId), default: 0] += 1
        }

        var accounts: [UsageAccount] = []
        for item in providerItems {
            guard case .object(let obj) = item,
                  let providerId = nonEmptyString(obj["providerId"]),
                  case .bool(true) = obj["enabled"]
            else {
                continue
            }

            let name = nonEmptyString(obj["name"]) ?? providerId
            let refreshFailed = hasLastError(in: obj)

            let snapshot = snapshotsByProviderId[providerId]
            // Some collectors (MiniMax) set startedAt to the quota window start, so a
            // successful refresh can give the reading a more accurate time.
            let snapshotTime = snapshot.flatMap { parseISO8601($0["startedAt"]) }
            let successTime = parseISO8601(obj["lastSuccessAt"])
                ?? (refreshFailed ? nil : parseISO8601(obj["lastRefreshAt"]))
            let observedAt = snapshotTime.map { max($0, successTime ?? $0) }
            let quotas = snapshot.map { decodeQuotas(from: $0, providerId: providerId) } ?? []
            let sharesCard = cardAccountsPerProvider[baseProviderID(providerId), default: 0] > 1
            let (details, moreDetails) = snapshot.map {
                decodeDetails(from: $0, countsAccountBadges: !sharesCard)
            } ?? ([], [])

            accounts.append(
                UsageAccount(
                    id: providerId,
                    name: name,
                    quotas: quotas,
                    details: details,
                    moreDetails: moreDetails,
                    observedAt: observedAt,
                    refreshFailed: refreshFailed
                )
            )
        }

        return UsageDashboard(accounts: accounts)
    }

    static func decodeRefreshFailureCount(data: Data) throws -> Int {
        let root: JSONValue
        do {
            root = try JSONDecoder().decode(JSONValue.self, from: data)
        } catch {
            throw UsageClientError.decodingFailed
        }

        guard case .object(let envelope) = root,
              case .bool(true) = envelope["ok"],
              case .array(let items) = envelope["results"]
        else {
            throw UsageClientError.decodingFailed
        }

        var failedCount = 0
        for item in items {
            guard case .object(let obj) = item,
                  case .bool(let ok) = obj["ok"]
            else {
                throw UsageClientError.decodingFailed
            }
            if !ok {
                failedCount += 1
            }
        }
        return failedCount
    }

    private static func hasLastError(in object: [String: JSONValue]) -> Bool {
        guard let value = object["lastError"] else {
            return false
        }
        switch value {
        case .null:
            return false
        case .string(let message):
            return !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        default:
            return true
        }
    }

    private static func decodeQuotas(from snapshot: [String: JSONValue], providerId: String) -> [UsageQuota] {
        guard case .object(let raw) = snapshot["raw"] else { return [] }

        var occurrences: [String: Int] = [:]
        if case .array(let lines) = raw["lines"] {
            return lines.compactMap(decodeProgressLine).map {
                makeQuota($0, providerId: providerId, occurrences: &occurrences)
            }
        }
        if case .object(let quota) = raw["quota"], let parsed = decodeMiniMaxQuota(quota) {
            return [makeQuota(parsed, providerId: providerId, occurrences: &occurrences)]
        }
        return []
    }

    // The web card split (`splitDashboardLines` in apps/web/src/pages/dashboard-page.tsx): a snapshot
    // with more than three lines shows these labels directly and the rest behind Show Details.
    private static let summaryTextLabels: Set<String> = ["Today", "Included Spend"]
    private static let summaryBadgeLabels: Set<String> = ["Status", "Account"]

    private static func baseProviderID(_ providerId: String) -> String {
        String(providerId.prefix { $0 != ":" })
    }

    private static func hasCardLines(_ snapshot: [String: JSONValue]) -> Bool {
        guard case .object(let raw) = snapshot["raw"] else { return false }
        if case .array = raw["lines"] { return true }
        if case .object = raw["quota"] { return true }
        return false
    }

    private static func isAccountBadge(_ line: JSONValue) -> Bool {
        guard case .object(let obj) = line, case .string("badge") = obj["type"] else { return false }
        if case .string("Account") = obj["label"] { return true }
        return false
    }

    private static func decodeDetails(
        from snapshot: [String: JSONValue],
        countsAccountBadges: Bool
    ) -> (details: [UsageDetail], moreDetails: [UsageDetail]) {
        guard case .object(let raw) = snapshot["raw"] else { return ([], []) }
        guard case .array(let lines) = raw["lines"] else {
            // A quota snapshot (MiniMax): the web card adds these lines (linesFromRaw in format.ts).
            guard case .object = raw["quota"] else { return ([], []) }
            let details = [("Plan", raw["planName"]), ("Region", raw["region"])].compactMap { label, value in
                nonEmptyString(value).map { UsageDetail(id: label, label: label, value: $0) }
            }
            return (details, [])
        }
        // An Account badge is a summary line, so leaving it out of the count keeps it in details.
        let lineCount = countsAccountBadges ? lines.count : lines.filter { !isAccountBadge($0) }.count
        var details: [UsageDetail] = []
        var moreDetails: [UsageDetail] = []
        for (index, line) in lines.enumerated() {
            guard case .object(let obj) = line,
                  case .string(let rawLabel) = obj["label"],
                  let label = nonEmptyString(obj["label"])
            else {
                continue
            }
            let id = "\(index):\(label)"
            let detail: UsageDetail
            let isSummary: Bool
            // The web matches the label as sent, without trimming.
            switch nonEmptyString(obj["type"]) {
            case "text":
                guard let value = nonEmptyString(obj["value"]) else { continue }
                detail = UsageDetail(id: id, label: label, value: value)
                isSummary = summaryTextLabels.contains(rawLabel)
            case "badge":
                detail = UsageDetail(
                    id: id,
                    label: label,
                    value: nonEmptyString(obj["text"]),
                    expiresAt: parseISO8601(obj["expiresAt"]),
                    tone: nonEmptyString(obj["tone"]),
                    isBadge: true
                )
                isSummary = summaryBadgeLabels.contains(rawLabel)
            default:
                continue
            }
            if lineCount <= 3 || isSummary {
                details.append(detail)
            } else {
                moreDetails.append(detail)
            }
        }
        return (details, moreDetails)
    }

    private struct ParsedQuota {
        let label: String
        let used: Double
        let limit: Double
        let format: UsageQuotaFormat
        let resetsAt: Date?
    }

    private static func makeQuota(
        _ parsed: ParsedQuota,
        providerId: String,
        occurrences: inout [String: Int]
    ) -> UsageQuota {
        occurrences[parsed.label, default: 0] += 1
        let occurrence = occurrences[parsed.label, default: 0]
        let stableID = "\(providerId.utf8.count):\(providerId)\(parsed.label.utf8.count):\(parsed.label):\(occurrence)"
        return UsageQuota(
            id: stableID,
            label: parsed.label,
            used: parsed.used,
            limit: parsed.limit,
            format: parsed.format,
            resetsAt: parsed.resetsAt
        )
    }

    private static func decodeProgressLine(_ value: JSONValue) -> ParsedQuota? {
        guard case .object(let obj) = value,
              nonEmptyString(obj["type"]) == "progress",
              let label = nonEmptyString(obj["label"]),
              let used = finiteNumber(obj["used"]), used >= 0,
              let limit = finiteNumber(obj["limit"]), limit > 0
        else {
            return nil
        }

        let format: UsageQuotaFormat
        if let value = obj["format"] {
            if case .null = value {
                format = .percent
            } else {
                guard let decoded = decodeFormat(value) else { return nil }
                format = decoded
            }
        } else {
            format = .percent
        }
        return ParsedQuota(
            label: label,
            used: used,
            limit: limit,
            format: format,
            resetsAt: parseISO8601(obj["resetsAt"])
        )
    }

    private static func decodeMiniMaxQuota(_ obj: [String: JSONValue]) -> ParsedQuota? {
        guard let used = finiteNumber(obj["used"]), used >= 0,
              let limit = finiteNumber(obj["limit"]), limit > 0
        else { return nil }

        let label = nonEmptyString(obj["label"]) ?? "Usage"
        let format: UsageQuotaFormat = nonEmptyString(obj["format"]) == "count"
            ? .count(suffix: nonEmptyString(obj["suffix"]) ?? "prompts")
            : .percent
        return ParsedQuota(
            label: label, used: used, limit: limit, format: format,
            resetsAt: parseISO8601(obj["resetsAt"])
        )
    }

    private static func decodeFormat(_ value: JSONValue?) -> UsageQuotaFormat? {
        guard let value else { return nil }
        switch value {
        case .string(let kind):
            return mapFormat(kind: kind, suffix: nil)
        case .object(let obj):
            guard let kind = nonEmptyString(obj["kind"] ?? obj["type"]) else {
                return nil
            }
            let suffix = nonEmptyString(obj["suffix"] ?? obj["unit"])
            return mapFormat(kind: kind, suffix: suffix)
        default:
            return nil
        }
    }

    private static func mapFormat(kind: String, suffix: String?) -> UsageQuotaFormat? {
        switch kind.lowercased() {
        case "percent", "percentage":
            return .percent
        case "usd", "dollars", "currency":
            return .usd
        case "count":
            return .count(suffix: suffix)
        default:
            return nil
        }
    }

    private static func nonEmptyString(_ value: JSONValue?) -> String? {
        guard case .string(let str) = value else {
            return nil
        }
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func finiteNumber(_ value: JSONValue?) -> Double? {
        let number: Double?
        switch value {
        case .number(let raw): number = raw
        case .string(let raw): number = Double(raw.trimmingCharacters(in: .whitespacesAndNewlines))
        default: number = nil
        }
        guard let number, number.isFinite else { return nil }
        return number
    }

    private static func parseISO8601(_ value: JSONValue?) -> Date? {
        guard let raw = nonEmptyString(value) else {
            return nil
        }

        let fractionalFormatter = ISO8601DateFormatter()
        fractionalFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractionalFormatter.date(from: raw) {
            return date
        }

        let standardFormatter = ISO8601DateFormatter()
        standardFormatter.formatOptions = [.withInternetDateTime]
        return standardFormatter.date(from: raw)
    }
}

private enum JSONValue: Decodable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let bool = try? container.decode(Bool.self) {
            self = .bool(bool)
        } else if let number = try? container.decode(Double.self) {
            self = .number(number)
        } else if let string = try? container.decode(String.self) {
            self = .string(string)
        } else if let array = try? container.decode([JSONValue].self) {
            self = .array(array)
        } else if let object = try? container.decode([String: JSONValue].self) {
            self = .object(object)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported JSON value")
        }
    }
}
