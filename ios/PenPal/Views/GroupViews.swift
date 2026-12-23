import SwiftUI

/// One group: its poems, and everywhere it is or has been.
struct GroupView: View {
    @Environment(Store.self) private var store
    let id: String
    @State private var editing: GroupForm?
    @State private var send: PlanSend?

    var body: some View {
        let g = store.group(id)
        List {
            if let g {
                Section {
                    Text(g.titles).font(F.serif(19))
                    if !g.note.isEmpty { Text(g.note).font(F.sans(14)).foregroundStyle(P.muted) }
                    if !g.notes.isEmpty { Text(g.notes).font(F.sans(15)) }
                    if !g.poemIds.isEmpty {
                        Button("Send out") { send = PlanSend(id: "", poemIds: g.poemIds) }.buttonStyle(PrimaryButtonStyle(wide: true))
                    }
                }
                .listRowBackground(P.panel)
                places("Out now", g.out, empty: "Nowhere right now.")
                if !g.past.isEmpty { places("Before", g.past, empty: "") }
            } else {
                Text("This group was deleted.").foregroundStyle(P.muted)
            }
        }
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .navigationTitle(g?.name ?? "Group")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if let g { Button("Edit") { editing = GroupForm(id: g.id, name: g.name, poemIds: g.allIds, notes: g.notes) } }
            }
        }
        .sheet(item: $editing) { f in GroupEditSheet(form: f) }
        .sheet(item: $send) { t in SendSheet(journalId: t.id, poemIds: t.poemIds) }
    }

    private func places(_ title: String, _ rows: [GroupPlace], empty: String) -> some View {
        Section(header: ListHeader(title)) {
            if rows.isEmpty { Text(empty).font(F.sans(14)).foregroundStyle(P.muted) }
            ForEach(rows) { r in
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.name).font(F.sans(16, .semibold))
                    Text(r.titles).font(F.sans(14))
                    Text(r.line).font(F.sans(13.5)).foregroundStyle(P.muted)
                }
            }
        }
        .listRowBackground(P.panel)
    }
}

struct GroupEditSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var form: GroupForm
    @State private var error = ""
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Form {
                Section { TextField("Name, like Family poems", text: $form.name) }
                Section {
                    PoemToggles(poems: store.groupPoems, picked: $form.poemIds)
                } header: { ListHeader("Poems (\(form.poemIds.count))") } footer: { ListFooter("Three to five suits most journals.") }
                Section(header: ListHeader("Notes")) { TextField("Optional", text: $form.notes, axis: .vertical).lineLimit(1...6) }
                if !error.isEmpty { Section { Text(error).foregroundStyle(P.red) } }
                if !form.id.isEmpty {
                    Section { Button("Delete this group", role: .destructive) { confirmDelete = true } } footer: { ListFooter("Its poems and their history stay.") }
                }
            }
            .navigationTitle(form.id.isEmpty ? "New group" : "Edit group")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        if let r = store.decode(SaveResult.self, store.change("saveGroup", jsonText(form))) {
                            if r.error.isEmpty { dismiss() } else { error = r.error }
                        } else { error = "Could not save." }
                    }
                    .fontWeight(.semibold)
                }
            }
            .confirmationDialog("Delete this group?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) {
                    store.change("removeGroup", form.id)
                    dismiss()
                }
            }
        }
    }
}
