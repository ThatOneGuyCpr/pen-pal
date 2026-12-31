import SwiftUI

struct PoemsView: View {
    @Environment(Store.self) private var store
    @State private var query = ""
    @State private var adding = false
    @State private var newGroup: GroupForm?

    var body: some View {
        let poems = store.poems(query)
        List {
            if query.isEmpty, let n = store.vaultNews {
                Section {
                    if !n.fresh.isEmpty { Text("\(n.fresh.count) new note\(n.fresh.count == 1 ? "" : "s") in your poems folder: \(names(n.fresh)).").font(F.sans(15)) }
                    if !n.lost.isEmpty { Text("Pen Pal cannot find the note for \(names(n.lost)). It may have been renamed.").font(F.sans(15)) }
                    NavigationLink(value: ObsidianRoute()) { Text(n.fresh.isEmpty ? "Find it" : "Look").foregroundStyle(P.blue) }
                    Button("Not now") { store.vaultSeen() }
                }
                .listRowBackground(P.panel)
            }
            if query.isEmpty && poems.count > 1 {
                Section(header: ListHeader("Groups")) {
                    ForEach(store.groups) { g in
                        NavigationLink(value: GroupRoute(id: g.id)) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(g.name).font(F.sans(16, .semibold))
                                Text(g.titles).font(F.sans(13.5)).foregroundStyle(P.muted).lineLimit(2)
                                Text(g.line).font(F.sans(13.5)).foregroundStyle(P.blue)
                            }
                        }
                        .listRowBackground(P.panel)
                    }
                    Button { newGroup = GroupForm() } label: { Label("New group", systemImage: "plus") }.listRowBackground(P.panel)
                }
            }
            if poems.isEmpty {
                Text(query.isEmpty ? "No poems yet. Add your titles: titles and notes only, never the poems themselves." : "No poems match.")
                    .font(F.sans(14)).foregroundStyle(P.muted).listRowBackground(P.panel)
            }
            part("Ready to send", poems.filter { $0.state == "ready" })
            part("Still working on", poems.filter { $0.state == "draft" })
            part("Out and published", poems.filter { $0.state != "ready" && $0.state != "draft" })
        }
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .searchable(text: $query, prompt: "Search your poems")
        .navigationTitle("Poems")
        .task { await store.watchVault() }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                NavigationLink(value: ObsidianRoute()) { Image(systemName: "link") }.accessibilityLabel("Poems in Obsidian")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Image(systemName: "plus") }.accessibilityLabel("Add poems")
            }
        }
        .navigationDestination(for: PoemRoute.self) { r in PoemDetailView(id: r.id) }
        .navigationDestination(for: GroupRoute.self) { r in GroupView(id: r.id) }
        .navigationDestination(for: ObsidianRoute.self) { _ in ObsidianView() }
        .sheet(isPresented: $adding) { AddPoemsSheet() }
        .sheet(item: $newGroup) { f in GroupEditSheet(form: f) }
    }

    private func names(_ list: [VaultNews.Note]) -> String {
        list.prefix(3).map { "\u{201c}\($0.title)\u{201d}" }.joined(separator: ", ") + (list.count > 3 ? " and \(list.count - 3) more" : "")
    }

    @ViewBuilder private func part(_ name: String, _ poems: [PoemRow]) -> some View {
        if !poems.isEmpty {
            Section(header: ListHeader(name)) {
                ForEach(poems) { p in
                    NavigationLink(value: PoemRoute(id: p.id)) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(p.title).font(F.sans(16, .semibold))
                            Text(p.label).font(F.sans(13.5)).foregroundStyle(p.state == "out" ? P.blue : P.muted)
                        }
                    }
                    .listRowBackground(P.panel)
                }
            }
        }
    }
}

struct AddPoemsSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var ready = true

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("One title per line", text: $text, axis: .vertical).lineLimit(5...14)
                } footer: {
                    ListFooter("Titles only. Pen Pal never keeps the poems themselves.")
                }
                Section {
                    Picker("They are", selection: $ready) {
                        Text("Ready to send").tag(true)
                        Text("Drafts").tag(false)
                    }
                }
            }
            .navigationTitle("Add poems")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        store.change("addTitles", text, ready ? "ready" : "draft")
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

struct PoemDetailView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var title = ""
    @State private var status = "draft"
    @State private var notes = ""
    @State private var lines = ""
    @State private var pages = ""
    @State private var seasons: [String] = []
    @State private var note = ""
    @State private var noteLine = ""
    @State private var paths: [String] = []
    @State private var choosing = false
    @Environment(\.openURL) private var openURL
    @State private var loaded = false
    @State private var error = ""
    @State private var confirmDelete = false

    var body: some View {
        let p = store.poem(id)
        Form {
            if let p {
                Section {
                    TextField("Title", text: $title)
                    Picker("Status", selection: $status) {
                        Text("Draft").tag("draft")
                        Text("Ready to send").tag("ready")
                        Text("Published elsewhere").tag("published")
                    }
                } footer: {
                    ListFooter(p.label)
                }
                Section {
                    LabeledContent("Lines") { TextField("Not noted", text: $lines).multilineTextAlignment(.trailing).keyboardType(.numberPad) }
                    LabeledContent("Pages") { TextField("Not noted", text: $pages).multilineTextAlignment(.trailing).keyboardType(.numberPad) }
                    DisclosureGroup(seasons.isEmpty ? "Season, if it has one" : "Season: \(seasons.joined(separator: ", "))") {
                        PoemToggles(poems: ["spring", "summer", "fall", "winter"].map { PoemChoice(id: $0, title: $0.capitalized) }, picked: $seasons)
                    }
                } footer: {
                    ListFooter("Optional. Used to check journals' limits and match poems to the right issue.")
                }
                if store.vault != nil || !p.noteLink.isEmpty {
                    Section {
                        if let url = URL(string: p.noteLink), !p.noteLink.isEmpty {
                            Button { openURL(url) { ok in if !ok { noteLine = "Obsidian did not open. Is it on this iPhone?" } } } label: { Label("Open in Obsidian", systemImage: "arrow.up.forward.app") }
                        }
                        if store.vault != nil {
                            Button { choosing = true } label: {
                                LabeledContent("Note") { Text(note.isEmpty ? "None" : note).multilineTextAlignment(.trailing) }
                            }
                            .foregroundStyle(P.ink)
                            if !note.isEmpty { Button("Count its lines") { count() } }
                        }
                        if !noteLine.isEmpty { Text(noteLine).font(F.sans(14)).foregroundStyle(P.ink2) }
                    } header: { ListHeader("Obsidian") } footer: {
                        ListFooter("Pen Pal opens the note only to count its lines. The poem is never saved here.")
                    }
                }
                Section(header: ListHeader("Notes")) {
                    TextField("Revisions, where it fits, anything", text: $notes, axis: .vertical).lineLimit(3...8)
                }
                if !p.history.isEmpty {
                    Section(header: ListHeader("Where it's been")) {
                        ForEach(p.history) { h in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(h.journal).font(F.sans(15, .semibold))
                                Text(h.line).font(F.sans(13)).foregroundStyle(P.muted)
                            }
                        }
                    }
                }
                PoemMatchesSection(poemId: id)
                if !error.isEmpty { Section { Text(error).foregroundStyle(P.red) } }
                Section {
                    Button("Remove this poem", role: .destructive) { confirmDelete = true }
                }
            }
        }
        .navigationTitle(p?.title ?? "Poem")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") {
                    struct Edit: Encodable { let id: String; let title: String; let status: String; let notes: String; let lines: String; let pages: String; let seasons: [String]; let obsidian: String }
                    if let r = store.decode(SaveResult.self, store.change("savePoem", jsonText(Edit(id: id, title: title, status: status, notes: notes, lines: lines, pages: pages, seasons: seasons, obsidian: note)))) {
                        error = r.error
                    }
                }
                .fontWeight(.semibold)
            }
        }
        .onAppear {
            guard !loaded, let p else { return }
            title = p.title; status = p.status; notes = p.notes; lines = p.lines; pages = p.pages; seasons = p.seasons; note = p.obsidian; loaded = true
        }
        .task {
            guard store.vault != nil else { return }
            paths = await store.listNotes()
            if note.isEmpty, let p {
                let hit = store.findNote(paths, title: p.title)
                if !hit.isEmpty { noteLine = "Found \(hit). Tap Note to link it." }
            }
        }
        .sheet(isPresented: $choosing) {
            NotePicker(paths: paths, title: title, current: note) { picked in
                note = picked
                noteLine = picked.isEmpty ? "Unlinked. Tap Save to keep it." : ""
                if !picked.isEmpty { count() }
            }
        }
        .confirmationDialog("Remove this poem?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                store.change("removePoem", id)
                dismiss()
            }
        } message: {
            Text("It comes out of any submissions too.")
        }
    }

    private func count() {
        noteLine = "Reading…"
        Task {
            switch await store.countNote(note, title: title) {
            case .lines(0): noteLine = "Pen Pal found no lines of a poem in that note."
            case .lines(let n):
                noteLine = lines == "\(n)" ? "\(n) line\(n == 1 ? "" : "s"), the same as here." : "Counted \(n) line\(n == 1 ? "" : "s"). Tap Save to keep it."
                lines = "\(n)"
            case .failed(let why): noteLine = why
            }
        }
    }
}
