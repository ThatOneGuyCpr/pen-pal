import SwiftUI

struct PoemsView: View {
    @Environment(Store.self) private var store
    @State private var query = ""
    @State private var adding = false
    @State private var newGroup: GroupForm?

    var body: some View {
        let poems = store.poems(query)
        List {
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
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .searchable(text: $query, prompt: "Search your poems")
        .navigationTitle("Poems")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Image(systemName: "plus") }.accessibilityLabel("Add poems")
            }
        }
        .navigationDestination(for: PoemRoute.self) { r in PoemDetailView(id: r.id) }
        .navigationDestination(for: GroupRoute.self) { r in GroupView(id: r.id) }
        .sheet(isPresented: $adding) { AddPoemsSheet() }
        .sheet(item: $newGroup) { f in GroupEditSheet(form: f) }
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
                    struct Edit: Encodable { let id: String; let title: String; let status: String; let notes: String; let lines: String; let pages: String; let seasons: [String] }
                    if let r = store.decode(SaveResult.self, store.change("savePoem", jsonText(Edit(id: id, title: title, status: status, notes: notes, lines: lines, pages: pages, seasons: seasons)))) {
                        error = r.error
                    }
                }
                .fontWeight(.semibold)
            }
        }
        .onAppear {
            guard !loaded, let p else { return }
            title = p.title; status = p.status; notes = p.notes; lines = p.lines; pages = p.pages; seasons = p.seasons; loaded = true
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
}
