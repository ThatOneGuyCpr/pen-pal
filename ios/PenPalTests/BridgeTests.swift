import XCTest
@testable import PenPal

/// The rules run in JavaScriptCore on the phone exactly as in Node: every screen's JSON decodes.
@MainActor
final class BridgeTests: XCTestCase {
    static let doc = """
    {"rev":13,"saveId":"pc1","savedOn":"DESKTOP","savedAt":"2026-11-24T09:02:00","lineage":["pc0"],
     "poems":[{"id":"p1","title":"Salt","status":"ready"},{"id":"p2","title":"Ferry","status":"draft"}],
     "journals":[{"id":"pl","name":"Poet Lore","opens":"2025-04-01","closes":"2025-05-31","repeat":"yearly","extraWindows":[{"opens":"10-01","closes":"11-30"}],"notify":true,"replyDays":210,"pays":"yes","fee":0,"maxPoems":5,"simSubs":"yes"},
                 {"id":"rm","name":"Rust & Moth","opens":"2026-12-01","closes":"2026-12-20","repeat":"yearly","extraWindows":[{"opens":"06-01","closes":"06-20"},{"opens":"09-01","closes":"09-20"}],"notify":true,"replyDays":60}],
     "submissions":[{"id":"s1","journalId":"pl","poemIds":["p2"],"sentDate":"2026-05-01","status":"pending"}],
     "settings":{"theme":"dark","notifyDays":3}}
    """

    func testEveryScreenDecodes() throws {
        let b = Bridge()
        XCTAssertTrue(b.isReady, b.lastError ?? "")
        let meta = try XCTUnwrap(b.json(Meta.self, "load", Self.doc), b.lastError ?? "")
        XCTAssertEqual(meta.saveId, "pc1")
        let today = "2026-11-24"
        XCTAssertNotNil(b.json(Desk.self, "desk", today), b.lastError ?? "desk")
        let list = try XCTUnwrap(b.json(JournalList.self, "journals", today, "all", ""), b.lastError ?? "journals")
        XCTAssertEqual(list.items.map(\.name), ["Poet Lore", "Rust & Moth"])
        let rm = try XCTUnwrap(b.json(JDetail.self, "journal", "rm", today), b.lastError ?? "journal")
        XCTAssertEqual(rm.bars.count, 3)
        XCTAssertNotNil(b.json(DirList.self, "directory", "", today), b.lastError ?? "directory")
        XCTAssertNotNil(b.json([PoemRow].self, "poems", "", today), b.lastError ?? "poems")
        XCTAssertNotNil(b.json(PoemDetail.self, "poem", "p1", today), b.lastError ?? "poem")
        XCTAssertNotNil(b.json(Subs.self, "subs", today), b.lastError ?? "subs")
        XCTAssertNotNil(b.json([PickJournal].self, "journalPicker", today), b.lastError ?? "picker")
        XCTAssertNotNil(b.json(SendForm.self, "sendForm", "pl", today), b.lastError ?? "sendForm")
        XCTAssertNotNil(b.json(SendCheck.self, "sendCheck", #"{"journalId":"pl","poemIds":["p1"],"sentDate":"2026-11-24","feePaid":""}"#, today), b.lastError ?? "check")
        XCTAssertNotNil(b.json(DocSettings.self, "settings", today), b.lastError ?? "settings")
        XCTAssertNotNil(b.json(JForm.self, "blankJournal"), b.lastError ?? "blank")
        let plan = try XCTUnwrap(b.json([PlanItem].self, "reminderPlan", today, 60, "[]"), b.lastError ?? "plan")
        XCTAssertEqual(plan.map(\.title), ["Poet Lore closes in 3 days", "Rust & Moth opens in 3 days", "Rust & Moth closes in 3 days"])
        let summary = try XCTUnwrap(b.json(Summary.self, "summary", Self.doc))
        XCTAssertEqual(summary.counts, "2 journals, 2 poems, 1 submission")
    }

    func testSaveChain() throws {
        let b = Bridge()
        _ = b.json(Meta.self, "load", Self.doc)
        b.run("setNotify", "pl", false)
        let out = try XCTUnwrap(b.raw("stamp", Self.doc, "iPhone", "2026-11-24T10:00:00", "ip1"))
        let meta = try XCTUnwrap(b.json(Meta.self, "metaOf", out))
        XCTAssertEqual(meta.rev, 14)
        XCTAssertEqual(meta.lineage, ["pc0", "pc1"])
        XCTAssertTrue(try XCTUnwrap(b.run("buildsOn", out, "pc1")).toBool())
    }
}

@MainActor
final class BridgeTests11: XCTestCase {
    func testNewScreensDecode() throws {
        let b = Bridge()
        _ = b.json(Meta.self, "load", BridgeTests.doc)
        let today = "2026-11-24"
        XCTAssertNotNil(b.json(BudgetModel.self, "budget", "2026-11", today), b.lastError ?? "budget")
        XCTAssertNotNil(b.json(Insights.self, "insights"), b.lastError ?? "insights")
        let form = try XCTUnwrap(b.json(SubForm.self, "subForm", "s1"), b.lastError ?? "subForm")
        XCTAssertEqual(form.poemIds, ["p2"])
        XCTAssertNotNil(b.json(HistoryInfo.self, "history"), b.lastError ?? "history")
        XCTAssertNotNil(b.json(SendForm.self, "sendForm", "pl", today, "s1"), b.lastError ?? "sendForm edit")
    }
}

/// 1.3: what each new screen reads decodes, from the same file the Windows app writes.
@MainActor
final class BridgeTests13: XCTestCase {
    func testSubmittingScreensDecode() throws {
        let b = Bridge()
        XCTAssertNotNil(b.json(Meta.self, "load", BridgeTests.doc))
        let today = "2026-11-24"
        XCTAssertNotNil(b.json(RuleChoices.self, "ruleChoices"), b.lastError ?? "")
        let kit = try XCTUnwrap(b.json(KitModel.self, "kit"), b.lastError ?? "")
        var k = kit.kit
        k.name = "Ada Poet"
        b.run("saveKit", jsonText(k))
        XCTAssertEqual(b.json(KitModel.self, "kit")?.kit.name, "Ada Poet")
        let form = try XCTUnwrap(b.json(BatchForm.self, "batchForm"), b.lastError ?? "")
        let rows = form.journals.prefix(2).map { BatchRow(key: $0.key, name: $0.name, fee: $0.fee, poemIds: form.poems.prefix(1).map(\.id)) }
        let check = try XCTUnwrap(b.json(BatchCheck.self, "batchCheck", jsonText(BatchDraft(sentDate: today, rows: Array(rows))), today), b.lastError ?? "")
        XCTAssertEqual(check.warnings.count, 2)
        XCTAssertNotNil(b.json(PlanModel.self, "planModel", jsonText(PlanAsk()), today), b.lastError ?? "")
        XCTAssertNotNil(b.json([Withdrawal].self, "withdrawals", ""), b.lastError ?? "")
        let help = "{\"journalId\":\"\(form.journals[0].key.dropFirst(2))\",\"poemIds\":[\"\(form.poems[0].id)\"]}"
        XCTAssertFalse(try XCTUnwrap(b.json(SendHelp.self, "sendHelp", help), b.lastError ?? "").letter.isEmpty)
    }
}

/// 1.4: groups, and the new fields on poems and journals.
@MainActor
final class BridgeTests14: XCTestCase {
    func testGroupsDecode() throws {
        let b = Bridge()
        XCTAssertNotNil(b.json(Meta.self, "load", BridgeTests.doc))
        let today = "2026-11-24"
        let poems = try XCTUnwrap(b.json([PoemChoice].self, "groupPoems"), b.lastError ?? "")
        let r = try XCTUnwrap(b.json(SaveResult.self, "saveGroup", jsonText(GroupForm(name: "Sea", poemIds: poems.map(\.id)))), b.lastError ?? "")
        XCTAssertEqual(r.error, "")
        XCTAssertEqual(b.json([GroupRow].self, "groups", today)?.count, 1, b.lastError ?? "")
        XCTAssertNotNil(b.json(GroupDetail.self, "group", r.id, today), b.lastError ?? "")
        XCTAssertNotNil(b.json(PoemDetail.self, "poem", poems[0].id, today), b.lastError ?? "")
        XCTAssertNotNil(b.json(JForm.self, "blankJournal"), b.lastError ?? "")
        let ask = PlanAsk(poemIds: poems.map(\.id), group: "on")
        XCTAssertNotNil(b.json(PlanModel.self, "planModel", jsonText(ask), today), b.lastError ?? "")
    }
}

/// 1.5: what kind of no, and notes in Obsidian.
@MainActor
final class BridgeTests15: XCTestCase {
    func testRepliesDecode() throws {
        let b = Bridge()
        XCTAssertNotNil(b.json(Meta.self, "load", BridgeTests.doc))
        let today = "2026-11-24"
        let kinds = try XCTUnwrap(b.json([ReplyKind].self, "replyKinds", "s1", today), b.lastError ?? "")
        XCTAssertEqual(kinds.map(\.warm), [false, true, true])
        XCTAssertTrue(try XCTUnwrap(b.run("setReply", jsonText(ReplyForm(id: "s1", kind: "invited", notes: "Loved Ferry", remind: true)), "2026-08-01")).toBool())
        let done = try XCTUnwrap(b.json(Subs.self, "subs", today), b.lastError ?? "").done
        XCTAssertEqual(done.first?.kindLabel, "Asked to see more")
        let need = try XCTUnwrap(b.json(Desk.self, "desk", today), b.lastError ?? "").needs.first { $0.kind == "again" }
        XCTAssertEqual(need?.journalId, "pl")
        XCTAssertFalse(try XCTUnwrap(b.json(JDetail.self, "journal", "pl", today), b.lastError ?? "").warm.isEmpty)
        XCTAssertEqual(try XCTUnwrap(b.json(Insights.self, "insights", today), b.lastError ?? "").again.count, 1)
        let help = try XCTUnwrap(b.json(SendHelp.self, "sendHelp", #"{"journalId":"pl","poemIds":["p1"]}"#), b.lastError ?? "")
        XCTAssertTrue(help.again && help.letter.contains("inviting me"))
    }

    func testTheVaultIsListedCountedAndLinked() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("vault-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        for (path, text) in ["Poems/Salt.md": "# Salt\n\na secret line\nanother\n", "Poems/Fresh.md": "x\n", "Work/Plan.md": "y", ".obsidian/app.json": "{}", ".trash/Old.md": "z", "Poems/.Cloud.md.icloud": ""] {
            let f = dir.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: f)
        }
        let v = VaultFolder(url: dir)
        XCTAssertTrue(v.looksRight)
        XCTAssertEqual(VaultFolder(url: dir.deletingLastPathComponent()).vaultsInside.contains(dir.lastPathComponent), true)
        let paths = v.notes()
        XCTAssertEqual(paths, ["Poems/Cloud.md", "Poems/Fresh.md", "Poems/Salt.md", "Work/Plan.md"])
        XCTAssertThrowsError(try v.text(of: "../x.md"))
        XCTAssertThrowsError(try v.text(of: "Poems/Gone.md"))

        let b = Bridge()
        XCTAssertNotNil(b.json(Meta.self, "load", BridgeTests.doc))
        let m = try XCTUnwrap(b.json(NoteModel.self, "noteModel", jsonText(paths)), b.lastError ?? "")
        XCTAssertEqual(m.folder, "Poems")
        XCTAssertEqual(m.rows.first { $0.id == "p1" }?.path, "Poems/Salt.md")
        XCTAssertEqual(m.loose.map(\.title), ["Cloud", "Fresh"])
        let n = Int(try XCTUnwrap(b.run("countNote", try v.text(of: "Poems/Salt.md"), "Salt")).toInt32())
        XCTAssertEqual(n, 2)
        let form = NotesForm(vault: v.name, folder: "Poems", links: [.init(poemId: "p1", path: "Poems/Salt.md", lines: n)], add: [.init(path: "Poems/Fresh.md", lines: 1, status: "ready")])
        XCTAssertEqual(b.raw("applyNotes", jsonText(form)), "1 linked, 1 line count updated, 1 poem added")
        XCTAssertFalse(try XCTUnwrap(b.raw("json")).contains("secret"))
        let p = try XCTUnwrap(b.json(PoemDetail.self, "poem", "p1", "2026-11-24"), b.lastError ?? "")
        XCTAssertTrue(p.noteLink.hasPrefix("obsidian://open?vault="))
        XCTAssertNotNil(URL(string: p.noteLink))
        XCTAssertEqual(b.json(VaultInfo.self, "vault")?.linked, 2)
    }

    func testThePacketIsAWordFileAndTheVaultIsFollowed() throws {
        let b = Bridge()
        XCTAssertNotNil(b.json(Meta.self, "load", BridgeTests.doc))
        _ = b.raw("applyNotes", jsonText(NotesForm(vault: "V", folder: "Poems", links: [.init(poemId: "p1", path: "Poems/In Progress/Salt.md", lines: 2)], add: [])))
        XCTAssertEqual(b.json([PacketNote].self, "packetNotes", #"["p1"]"#)?.first?.path, "Poems/In Progress/Salt.md")
        let k = try XCTUnwrap(b.json(Packet.self, "packet", jsonText(PacketForm(journalId: "pl", poemIds: ["p1"])), jsonText(["p1": "a *secret* line \u{1F30A}\nanother\n"])), b.lastError ?? "")
        XCTAssertEqual(k.files.count, 1)
        let data = try XCTUnwrap(Data(base64Encoded: k.files[0].data))
        XCTAssertEqual(data.prefix(2), Data("PK".utf8))
        XCTAssertNotNil(data.range(of: Data("<w:i/></w:rPr><w:t xml:space=\"preserve\">secret".utf8)))
        XCTAssertNotNil(data.range(of: Data("\u{1F30A}".utf8)))
        XCTAssertFalse(try XCTUnwrap(b.raw("json")).contains("secret"))

        let paths = jsonText(["Poems/Complete/Salt.md", "Poems/Complete/Fresh.md"])
        let news = try XCTUnwrap(b.json(VaultNews.self, "vaultNews", paths), b.lastError ?? "")
        XCTAssertEqual(news.moved.map(\.id), ["p1"])
        XCTAssertEqual(news.fresh.map(\.title), ["Fresh"])
        XCTAssertNotNil(b.raw("followNotes", paths))
        XCTAssertEqual(b.json(PoemDetail.self, "poem", "p1", "2026-11-24")?.obsidian, "Poems/Complete/Salt.md")
        b.run("notesSeen", jsonText(["Poems/Complete/Fresh.md"]))
        XCTAssertEqual(b.json(VaultNews.self, "vaultNews", paths), VaultNews(moved: [], fresh: [], lost: []))
    }
}
