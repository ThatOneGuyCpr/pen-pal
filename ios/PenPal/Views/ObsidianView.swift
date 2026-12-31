import SwiftUI
import UniformTypeIdentifiers

/// Your poems next to their notes in Obsidian: matched by title, with each one's lines counted.
struct ObsidianView: View {
    @Environment(Store.self) private var store
    @State private var picking = false
    @State private var message = ""
    @State private var paths: [String] = []
    @State private var loading = false
    @State private var folder: String?                 // nil: let the rules guess
    @State private var stages: [String: String] = [:]  // folder -> what you say it holds, until you save
    @State private var changed: [String: String] = [:] // poem id -> the note you chose instead
    @State private var counts: [String: NoteCount] = [:]
    @State private var adding: [String] = []
    @State private var addReady = true
    @State private var choosing: NoteRow?
    @State private var saving = false

    var body: some View {
        let info = store.vaultInfo
        let model = store.vault == nil || paths.isEmpty ? nil : store.noteModel(paths, folder: folder, stages: stages)
        Form {
            Section {
                if let v = store.vault {
                    LabeledContent {
                        Button("Change") { picking = true }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(v.name)
                            Text(loading ? "Looking…" : "\(paths.count) note\(paths.count == 1 ? "" : "s"), \(info?.linked ?? 0) of your \(info?.total ?? 0) poems linked").font(F.sans(13)).foregroundStyle(P.muted)
                        }
                    }
                    Button("Disconnect this iPhone") { store.forgetVault(); paths = []; message = "Disconnected here. Your links and line counts stay." }
                } else {
                    if let i = info, !i.vault.isEmpty {
                        Text("Your poems are linked to the vault \(i.vault). Opening a note works as it is; choose the vault here to match notes and count lines on this iPhone.").font(F.sans(14.5)).foregroundStyle(P.ink2)
                    }
                    Button("Choose your vault") { picking = true }
                }
                if !message.isEmpty { Text(message).font(F.sans(14)).foregroundStyle(P.ink2) }
            } header: { ListHeader("Your vault") } footer: {
                ListFooter("In Files, open iCloud Drive, then Obsidian, and pick the vault itself. Pen Pal lists your notes by name and opens a poem's note only to count its lines. It never changes your vault, and never saves a poem.")
            }

            if let m = model {
                Section {
                    Picker("Your poems are in", selection: Binding(get: { m.folder }, set: { folder = $0; adding = [] })) {
                        Text("The whole vault").tag("")
                        ForEach(m.folders) { f in Text("\(f.path) (\(f.count))").tag(f.path) }
                    }
                }
                if !m.stages.isEmpty {
                    Section {
                        ForEach(m.stages) { f in
                            Picker("\(f.name) (\(f.count))", selection: Binding(get: { f.stage }, set: { stages[f.path] = $0 })) {
                                Text("Finished").tag("ready")
                                Text("Still working on").tag("draft")
                                Text("Neither").tag("none")
                            }
                        }
                    } header: { ListHeader("What each folder holds") } footer: {
                        ListFooter("Pen Pal marks those poems ready to send or draft to match. Move a note to your finished folder, save here, and its poem is ready.")
                    }
                }
                if !m.rows.isEmpty {
                    Section {
                        ForEach(m.rows) { r in
                            Button { choosing = r } label: { poemRow(r) }
                        }
                    } header: { ListHeader("Your poems") } footer: {
                        ListFooter("Matched by title. Tap one to choose a different note, or none. Line counts go on the poem, so its length is checked against each journal's limits.")
                    }
                }
                if !m.loose.isEmpty {
                    Section {
                        if m.loose.contains(where: { $0.stage.isEmpty }) {
                            Picker(m.loose.contains(where: { !$0.stage.isEmpty }) ? "Add the others as" : "Add them as", selection: $addReady) {
                                Text("Ready to send").tag(true)
                                Text("Drafts").tag(false)
                            }
                        }
                        ForEach(["ready", "draft", ""], id: \.self) { s in
                            let some = m.loose.prefix(200).filter { $0.stage == s }
                            if !some.isEmpty {
                                if m.loose.contains(where: { !$0.stage.isEmpty }) {
                                    Text(s == "ready" ? "Finished" : s == "draft" ? "Still working on" : "Other folders").font(F.sans(13.5, .semibold)).foregroundStyle(P.muted)
                                }
                                PoemToggles(poems: some.map { PoemChoice(id: $0.path, title: $0.title) }, picked: $adding)
                            }
                        }
                    } header: { ListHeader("Not in Pen Pal yet") } footer: { ListFooter("Switch on the ones that are poems. Only their titles are added.") }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .navigationTitle("Obsidian")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                if let m = model { Button(saving ? "Saving…" : "Save") { save(m) }.fontWeight(.semibold).disabled(saving) }
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { result in
            if case .success(let url) = result {
                message = store.connectVault(url)
                folder = nil; stages = [:]; changed = [:]; counts = [:]; adding = []
                Task { await load() }
            }
        }
        .sheet(item: $choosing) { r in
            NotePicker(paths: model?.notes.map(\.path) ?? paths, title: r.title, current: path(r)) { changed[r.id] = $0; Task { await count() } }
        }
        .task { await load() }
        .onChange(of: folder) { Task { await count() } }
    }

    private func path(_ r: NoteRow) -> String { changed[r.id] ?? r.path }

    private func poemRow(_ r: NoteRow) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(r.title).font(F.sans(16, .semibold)).foregroundStyle(P.ink)
                Text(path(r).isEmpty ? "No note" : path(r)).font(F.sans(13)).foregroundStyle(P.muted).multilineTextAlignment(.leading)
                if !r.note.isEmpty && changed[r.id] == nil { Text(r.note).font(F.sans(13)).foregroundStyle(P.blue) }
                if !r.change.isEmpty && changed[r.id] == nil { Text(r.change).font(F.sans(13)).foregroundStyle(P.blue) }
            }
            Spacer()
            if !path(r).isEmpty { Text(lineText(r)).font(F.sans(13.5)).foregroundStyle(P.ink2).multilineTextAlignment(.trailing) }
        }
    }

    private func lineText(_ r: NoteRow) -> String {
        guard let count = counts[path(r)] else { return "Reading…" }
        switch count {
        case .lines(0): return "No lines found"
        case .lines(let n): return "\(n) line\(n == 1 ? "" : "s")" + (r.had > 0 && r.had != n ? "\nyou had \(r.had)" : "")
        case .failed(let why): return why
        }
    }

    private func load() async {
        guard store.vault != nil else { return }
        loading = true
        paths = await store.listNotes()
        loading = false
        if paths.isEmpty { message = "No notes there. Pick the folder Obsidian opens." }
        await count()
    }

    /// Counts the notes on screen that have not been counted yet, one at a time.
    private func count() async {
        guard let m = store.noteModel(paths, folder: folder, stages: stages) else { return }
        for r in m.rows where !path(r).isEmpty && counts[path(r)] == nil {
            counts[path(r)] = await store.countNote(path(r), title: r.title)
        }
    }

    private func lines(_ path: String) -> Int? {
        if case .lines(let n)? = counts[path], n > 0 { return n }
        return nil
    }

    private func save(_ m: NoteModel) {
        saving = true
        Task {
            for p in adding where counts[p] == nil {
                counts[p] = await store.countNote(p, title: m.loose.first { $0.path == p }?.title ?? "")
            }
            let form = NotesForm(vault: store.vault?.name ?? "", folder: m.folder, stages: stages,
                                 links: m.rows.map { .init(poemId: $0.id, path: path($0), lines: lines(path($0))) },
                                 add: adding.map { .init(path: $0, lines: lines($0), status: addReady ? "ready" : "draft") },
                                 seen: m.loose.map(\.path))
            let said = store.change("applyNotes", jsonText(form)) ?? ""
            await store.watchVault(now: true)
            message = said.isEmpty ? "Nothing to change." : said + "."
            changed = [:]
            stages = [:]
            adding = []
            saving = false
        }
    }
}

/// Every note in your poems folder, to pick the right one for a poem.
struct NotePicker: View {
    @Environment(\.dismiss) private var dismiss
    let paths: [String]
    let title: String
    let current: String
    let onPick: (String) -> Void
    @State private var query = ""

    var body: some View {
        let words = query.lowercased().split(separator: " ")
        let list = paths.filter { p in words.allSatisfy { p.lowercased().contains($0) } }
        NavigationStack {
            List {
                if query.isEmpty { row("No note", "", on: current.isEmpty) }
                ForEach(list.prefix(500), id: \.self) { p in
                    row(String((p.split(separator: "/").last ?? "").dropLast(3)), p, on: p == current)
                }
                if list.isEmpty { Text(paths.isEmpty ? "Looking for your notes…" : "No notes match.").font(F.sans(14)).foregroundStyle(P.muted) }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search your notes")
            .navigationTitle("Note for \(title)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func row(_ name: String, _ path: String, on: Bool) -> some View {
        Button { onPick(path); dismiss() } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).foregroundStyle(P.ink)
                    if path.contains("/") { Text(path).font(F.sans(13)).foregroundStyle(P.muted) }
                }
                Spacer()
                if on { Image(systemName: "checkmark").foregroundStyle(P.blue) }
            }
        }
    }
}
