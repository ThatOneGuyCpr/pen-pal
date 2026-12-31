import Foundation

// Shapes returned by bridge.js. Each screen decodes what it shows; the document itself stays in JavaScript.

struct Meta: Decodable, Equatable {
    var rev: Int
    var saveId: String
    var savedOn: String
    var savedAt: String
    var lineage: [String]
    static let empty = Meta(rev: 0, saveId: "", savedOn: "", savedAt: "", lineage: [])
}

struct Summary: Decodable, Equatable {
    var journals: Int
    var poems: Int
    var submissions: Int
    var saved: String
    var counts: String
}

struct Desk: Decodable {
    var dateLabel: String
    var needs: [Need]
    var closing: [JCard]
    var opening: [JCard]
    var open: [JCard]
    var waiting: [Waiting]
    var fees: Fees
    var empty: Bool
    var noPoems: Bool
}

struct Need: Decodable, Identifiable {
    var id: String
    var kind: String
    var label: String
    var text: String
    var subId: String
    var poemId: String
    /// The journal to send to again, on a "Send again" card.
    var journalId: String?
}

struct JCard: Decodable, Identifiable {
    var id: String
    var name: String
    var detail: String
    var chip: String
    var tone: String
    var notify: Bool
}

struct Waiting: Decodable, Identifiable {
    var subId: String
    var journal: String
    var titles: String
    var line: String
    var id: String { subId }
}

struct Fees: Decodable {
    var label: String
    var spent: String
    var budget: String
    var left: String
    var over: Bool
}

struct JournalList: Decodable {
    var items: [JRow]
    var count: Int
}

struct JRow: Decodable, Identifiable {
    var id: String
    var name: String
    var line: String
    var chip: String
    var tone: String
    var pays: Bool
    var notify: Bool
    var always: Bool
    var warm: String
}

struct JDetail: Decodable {
    var id: String
    var name: String
    var url: String
    var notes: String
    var notify: Bool
    var always: Bool
    var line: String
    var chip: String
    var tone: String
    var hasDates: Bool
    var bars: [Bar]
    var todayPos: Double
    var periodsTitle: String
    var periodsText: String
    var facts: [Fact]
    var rules: [DirFact]
    var dirRules: String
    var warm: String
    var remindText: String
    var subs: [JSub]
    var form: JForm
    var open: Bool
}

struct Bar: Decodable, Hashable {
    var start: Double
    var width: Double
}

struct Fact: Decodable, Hashable {
    var label: String
    var value: String
}

struct JSub: Decodable, Identifiable {
    var id: String
    var titles: String
    var line: String
}

struct JForm: Codable, Equatable {
    var id: String
    var name: String
    var url: String
    var opens: String
    var closes: String
    var yearly: Bool
    var always: Bool
    var notify: Bool
    var replyDays: String
    var pays: String
    var reprints: String
    var fee: String
    var maxPoems: String
    var minPoems: String
    var editor: String
    var why: String
    var simSubs: String
    var notes: String
    var extra: String
    var rules: JRules
}

struct SaveResult: Decodable {
    var id: String
    var error: String
}

struct DirList: Decodable {
    var checked: String
    var total: Int
    var filters: Int
    var undated: Int
    var items: [DirRow]
}

struct DirRow: Decodable, Identifiable {
    var dirId: String
    var name: String
    var line: String
    var chip: String
    var tone: String
    var facts: String
    var note: String
    var mineId: String
    var url: String
    var focus: [String]
    var changed: Bool
    var id: String { dirId }
}

struct DirFact: Decodable, Identifiable {
    var label: String
    var value: String
    var id: String { label }
}

struct DirChange: Decodable, Identifiable {
    var label: String
    var mine: String
    var theirs: String
    var id: String { label }
}

struct DirEntry: Decodable {
    var dirId: String
    var name: String
    var url: String
    var note: String
    var line: String
    var chip: String
    var tone: String
    var focus: [String]
    var tags: [String]
    var facts: [DirFact]
    var mineId: String
    var checked: String
    var history: String
    var limits: [String]
    var rules: [DirFact]
    var changes: [DirChange]
}

/// Search choices for Find journals (logic.js's normalizeFindOpts).
struct FindOpts: Codable, Equatable {
    var q: String = ""
    var when: String = "soon"
    var within: Int = 30
    var maxFee: Double?
    var sim = false
    var pays = false
    var reprints = false
    var notSent = false
    var payMin: Double?
    var maxReply: Int?
    var format = ""
    var focus: [String] = []
    var sort = "smart"
}

struct KeyLabel: Decodable, Identifiable, Hashable {
    var key: String
    var label: String
    var id: String { key }
}

struct SavedFind: Decodable, Identifiable {
    var id: String
    var name: String
    var opts: FindOpts
}

struct PoemChoice: Decodable, Identifiable, Hashable {
    var id: String
    var title: String
}

struct FindMeta: Decodable {
    var when: [KeyLabel]
    var sorts: [KeyLabel]
    var focus: [KeyLabel]
    var saved: [SavedFind]
    var poems: [PoemChoice]
}

struct MatchItem: Decodable, Identifiable {
    var key: String
    var name: String
    var line: String
    var notes: String
    var mineId: String
    var dirId: String
    var canSend: Bool
    var id: String { key }
}

struct MatchList: Decodable {
    var placed: Bool
    var left: String
    var items: [MatchItem]
}

struct QuickForm: Decodable {
    var found: String
    var form: JForm
}

struct DirInfo: Decodable {
    var source: String
    var total: Int
    var checked: String
}

struct DirRoute: Hashable { let id: String; var poemId = "" }

struct PoemRow: Decodable, Identifiable {
    var id: String
    var title: String
    var notes: String
    var state: String
    var label: String
}

struct PoemDetail: Decodable {
    var id: String
    var title: String
    var status: String
    var notes: String
    var lines: String
    var pages: String
    var seasons: [String]
    var obsidian: String
    var noteLink: String
    var state: String
    var label: String
    var history: [PoemHistory]
}

struct PoemHistory: Decodable, Identifiable {
    var id: String
    var journal: String
    var line: String
}

struct PickJournal: Decodable, Identifiable, Hashable {
    var id: String
    var name: String
    var line: String
}

struct SendForm: Decodable {
    var journal: PickJournal
    var poems: [SendPoem]
    var max: Int?
    var fee: String
}

struct SendPoem: Decodable, Identifiable {
    var id: String
    var title: String
    var state: String
    var label: String
    var blocked: Bool
}

struct SendCheck: Decodable {
    var ok: [String]
    var warn: [String]
}

struct Subs: Decodable {
    var pending: [SubRow]
    var done: [SubRow]
}

struct SubRow: Decodable, Identifiable {
    var id: String
    var replyKind: String
    var kindLabel: String
    var notes: String
    var canBell: Bool
    var journal: String
    var journalId: String
    var titles: String
    var status: String
    var statusLabel: String
    var line: String
    var poems: [SubPoem]
}

struct SubPoem: Decodable, Identifiable {
    var id: String
    var title: String
    var withdrawn: Bool
}

struct DocSettings: Decodable {
    var theme: String
    var notifyDays: Int
    var deskDays: Int
    var followUpDays: Int
    var budget: Double?
}

struct PlanItem: Decodable, Identifiable {
    var key: String
    var title: String
    var body: String
    var fire: String
    var date: String
    var journalId: String
    var id: String { key }
}

/// Navigation targets.
struct JournalRoute: Hashable { let id: String }
struct PoemRoute: Hashable { let id: String }
struct FindRoute: Hashable {}
struct SendTarget: Identifiable { let id: String }  // a journal id, or "" to pick one first

// MARK: - 1.1: undo, editing submissions, budget, insights

struct HistoryInfo: Decodable {
    var undo: String
    var redo: String
}

struct UndoResult: Decodable {
    var label: String
}

struct SubForm: Codable, Identifiable {
    var id: String
    var journalId: String
    var poemIds: [String]
    var sentDate: String
    var feePaid: String
    var notes: String
    var status: String
    var responseDate: String
}

struct BudgetModel: Decodable {
    var month: String
    var name: String
    var prev: String
    var next: String
    var thisMonth: String
    var spent: String
    var planned: String
    var countPlanned: Bool
    var warnPct: Int
    var budget: String
    var budgetValue: String
    var left: String
    var over: Bool
    var warnAt: String
    var spentFrac: Double
    var plannedFrac: Double
    var warnFrac: Double
    var applies: String
    var items: [BudgetItem]
    var year: Int
    var yearLine: String
    var months: [BudgetMonth]
}

struct BudgetItem: Decodable, Hashable {
    var date: String
    var name: String
    var what: String
    var amount: String
    var planned: Bool
}

struct BudgetMonth: Decodable, Identifiable {
    var month: String
    var label: String
    var total: Double
    var spent: Double
    var planned: Double
    var budget: Double?
    var height: Double
    var cap: Double?
    var over: Bool
    var text: String
    var id: String { month }
}

struct Insights: Decodable {
    var empty: Bool
    var tiles: [Tile]
    var timed: [BarRow]
    var answered: [BarRow]
    var buckets: [BarRow]
    var counts: String
    var kinds: [BarRow]
    var kindsHint: String
    var again: [AgainRow]
}

struct Tile: Decodable, Hashable {
    var value: String
    var label: String
}

struct BarRow: Decodable, Hashable {
    var label: String
    var sub: String
    var frac: Double
    var text: String
}

struct BudgetRoute: Hashable {}
struct InsightsRoute: Hashable {}

/// The bar that offers Undo (or Redo) after a change.
struct UndoBar: Equatable {
    var text: String
    var redo: Bool
    var id = UUID()
}

// MARK: - 1.3: format rules, submission kit, withdrawals, several at once, the month's plan

struct JRules: Codable, Equatable {
    var types: [String] = []
    var via = ""
    var sendTo = ""
    var subject = ""
    var font = ""
    var size = ""
    var spacing = ""
    var files = ""
    var blind = "unknown"
    var nameOnPages = "unknown"
    var letterIn = ""
    var bioWords = ""
    var maxPages = ""
    var pagesPerPoem = ""
    var maxLines = ""
    var short = "unknown"
    var issues = ""
    var withdraw = ""
    var other = ""
}

struct RuleChoices: Decodable {
    var via: [KeyLabel]
    var spacing: [KeyLabel]
    var files: [KeyLabel]
    var letterIn: [KeyLabel]
    var types: [String]
}

struct CheckItem: Decodable, Identifiable {
    var id: String
    var level: String
    var text: String
}

struct SendHelp: Decodable {
    var asked: [CheckItem]
    var usual: [CheckItem]
    var usualLine: String
    var letter: String
    var bio: String
    var subject: String
    var titles: String
    var simultaneous: Bool
    var noSim: Bool
    var whyText: String
    var again: Bool
    var againText: String
    var noteLinks: [NoteLink]
    var missing: String
}

struct Kit: Codable, Equatable {
    var name = ""
    var email = ""
    var handles = ""
    var bioShort = ""
    var bio = ""
    var bioLong = ""
    var letter = ""
}

struct KitModel: Decodable {
    var kit: Kit
    var stock: String
    var ready: Bool
    var fields: [KeyLabel]
}

struct Withdrawal: Decodable, Identifiable {
    var key: String
    var name: String
    var titles: String
    var how: String
    var email: String
    var url: String
    var subject: String
    var body: String
    var id: String { key }
}

struct BatchChoice: Decodable, Identifiable {
    var key: String
    var name: String
    var fee: String
    var mine: Bool
    var id: String { key }
}

struct BatchForm: Decodable {
    var journals: [BatchChoice]
    var poems: [PoemChoice]
}

struct BatchRow: Encodable, Identifiable {
    var key: String
    var name: String
    var fee: String
    var poemIds: [String]
    var id: String { key }
}

struct BatchDraft: Encodable {
    var sentDate: String
    var rows: [BatchRow]
}

struct BatchCheck: Decodable {
    var warnings: [[String]]
    var ready: Bool
    var total: String
}

struct PlanAsk: Encodable {
    var month = ""
    var budget = ""
    var poemIds: [String]?
    var skip: [String] = []
    /// Set while planning with one group: its poems go out together.
    var group = ""
}

struct PlanModel: Decodable {
    var month: String
    var monthName: String
    var months: [KeyLabel]
    var count: Int
    var perPacket: Int
    var freeOnly: Bool
    var focus: [String]
    var allFocus: [KeyLabel]
    var budgetHint: String
    var poems: [PoemChoice]
    var using: [String]
    var summary: String
    var sentLine: String
    var emptyLine: String
    var footer: String
    var picks: [PlanPick]
}

struct PlanPick: Decodable, Identifiable {
    var key: String
    var name: String
    var journalId: String
    var dirId: String
    var fee: String
    var feeLine: String
    var kind: String
    var quick: Bool
    var sendBy: String
    var reasons: String
    var titles: String
    var notes: String
    var url: String
    var poemIds: [String]
    var openNow: Bool
    var id: String { key }
}

// MARK: - 1.4: groups

struct GroupRow: Decodable, Identifiable {
    var id: String
    var name: String
    var titles: String
    var line: String
    /// The ones still free to send.
    var poemIds: [String]
}

struct GroupPlace: Decodable, Identifiable {
    var id: String
    var name: String
    var titles: String
    var line: String
}

struct GroupDetail: Decodable {
    var id: String
    var name: String
    var notes: String
    var allIds: [String]
    var poemIds: [String]
    var titles: String
    var note: String
    var out: [GroupPlace]
    var past: [GroupPlace]
}

struct GroupForm: Encodable, Identifiable {
    var id = ""
    var name = ""
    var poemIds: [String] = []
    var notes = ""
}

struct GroupRoute: Hashable { let id: String }

// MARK: - 1.5: what kind of no, and poems kept in Obsidian

struct ReplyKind: Decodable, Identifiable {
    var key: String
    var label: String
    /// An encouraging one: worth a note, and worth sending there again.
    var warm: Bool
    /// What Pen Pal will do about it.
    var plan: String
    var id: String { key }
}

struct ReplyForm: Encodable {
    var id: String
    var kind: String
    var notes: String?
    var remind = false
}

struct AgainRow: Decodable, Identifiable {
    var id: String
    var name: String
    var line: String
}

struct NoteLink: Decodable, Identifiable {
    var id: String
    var title: String
    var link: String
}

struct VaultInfo: Decodable {
    var vault: String
    var folder: String
    var linked: Int
    var total: Int
}

struct NoteFolder: Decodable, Identifiable, Hashable {
    var path: String
    var count: Int
    var id: String { path }
}

struct NoteRef: Decodable, Identifiable, Hashable {
    var path: String
    var title: String
    /// "ready" or "draft" when its folder says so, else "".
    var stage: String
    var id: String { path }
}

struct NoteRow: Decodable, Identifiable {
    var id: String
    var title: String
    /// Its note in the vault, or "" when none was found.
    var path: String
    /// The line count the poem has now, 0 for none.
    var had: Int
    var note: String
    /// What saving will do to its status, or "".
    var change: String
}

/// A folder inside your poems folder, and what it holds: "ready", "draft" or "none".
struct StageFolder: Decodable, Identifiable {
    var path: String
    var name: String
    var count: Int
    var stage: String
    var id: String { path }
}

struct NoteModel: Decodable {
    var folder: String
    var folders: [NoteFolder]
    var total: Int
    var stages: [StageFolder]
    var rows: [NoteRow]
    var loose: [NoteRef]
    var notes: [NoteRef]
}

struct NotesForm: Encodable {
    struct Link: Encodable { let poemId: String; let path: String; let lines: Int? }
    struct New: Encodable { let path: String; let lines: Int?; let status: String }
    var vault: String
    var folder: String
    var stages: [String: String] = [:]
    var links: [Link]
    var add: [New]
    /// Notes shown and not added, so they are not brought up as new.
    var seen: [String] = []
}

/// What opening a note to count it gave: its lines, or what went wrong.
enum NoteCount: Equatable {
    case lines(Int)
    case failed(String)
}

struct ObsidianRoute: Hashable {}

// MARK: - 1.7: the Word file for a submission, and following the vault

struct PacketForm: Encodable {
    var journalId: String
    var poemIds: [String]
    var header: Bool?
    var numbers: Bool?
    var letter: String?
}

struct PacketFile: Decodable, Identifiable {
    var name: String
    var data: String
    var id: String { name }
}

struct Packet: Decodable {
    var files: [PacketFile]
    var pages: Int
    var blind: Bool
    var header: Bool
    var numbers: Bool
    /// The poems as plain text, only for journals that want them in the email itself.
    var text: String
    var line: String
    var warn: [String]
}

struct PacketNote: Decodable { var id: String; var path: String }

struct VaultNews: Decodable, Equatable {
    struct Moved: Decodable, Equatable { var id: String }
    struct Note: Decodable, Equatable { var path: String; var title: String }
    var moved: [Moved]
    var fresh: [Note]
    var lost: [Note]
}
