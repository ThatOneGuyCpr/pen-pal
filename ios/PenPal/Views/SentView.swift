import SwiftUI

struct SentView: View {
    @Environment(Store.self) private var store
    @State private var open: SubRow?
    @State private var send: SendTarget?
    @State private var batch: BatchTarget?
    @State private var withdraw: WithdrawTarget?
    @State private var editing: SubForm?

    var body: some View {
        let subs = store.subs
        List {
            Section(header: ListHeader("Waiting")) {
                if subs?.pending.isEmpty ?? true {
                    Text("Nothing out right now.").font(F.sans(14)).foregroundStyle(P.muted).listRowBackground(P.panel)
                }
                ForEach(subs?.pending ?? []) { s in row(s) }
            }
            if let done = subs?.done, !done.isEmpty {
                Section(header: ListHeader("Answered")) {
                    ForEach(done) { s in row(s) }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .navigationTitle("Sent")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                NavigationLink(value: InsightsRoute()) { Image(systemName: "chart.bar") }.accessibilityLabel("Insights")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button { send = SendTarget(id: "") } label: { Label("Send poems", systemImage: "paperplane") }
                    Button { batch = BatchTarget(rows: []) } label: { Label("Log several at once", systemImage: "square.stack") }
                } label: { Image(systemName: "plus") }.accessibilityLabel("Log a submission")
            }
        }
        .navigationDestination(for: InsightsRoute.self) { _ in InsightsView() }
        .sheet(item: $open) { s in SubSheet(sub: s, onEdit: { form in editing = form }, onAccepted: { withdraw = WithdrawTarget(key: "", congrats: true) }) }
        .sheet(item: $send) { t in SendSheet(journalId: t.id) }
        .sheet(item: $batch) { b in BatchSheet(rows: b.rows) }
        .sheet(item: $withdraw) { t in WithdrawSheet(target: t) }
        .sheet(item: $editing) { f in SendSheet(journalId: f.journalId, editing: f) }
        .onAppear {
            if store.demoScreen.hasPrefix("reply:") {
                let id = String(store.demoScreen.dropFirst(6))
                store.demoScreen = ""
                open = ((subs?.done ?? []) + (subs?.pending ?? [])).first { $0.id == id }
            }
            if store.demoScreen.hasPrefix("editsub:") { editing = store.subForm(String(store.demoScreen.dropFirst(8))); store.demoScreen = "" }
        }
    }

    private func row(_ s: SubRow) -> some View {
        Button { open = s } label: {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(s.journal).font(F.sans(16, .semibold)).foregroundStyle(P.ink)
                    Text(s.titles).font(F.sans(14)).foregroundStyle(P.ink2)
                    Text(s.line).font(F.sans(13)).foregroundStyle(P.muted)
                    if !s.kindLabel.isEmpty { Text(s.kindLabel).font(F.sans(13, .semibold)).foregroundStyle(s.replyKind == "form" ? P.muted : P.blue) }
                }
                Spacer()
                if s.status != "pending" { Chip(text: s.statusLabel, tone: s.status == "accepted" ? "blue" : "gray") }
            }
        }
        .listRowBackground(P.panel)
    }
}

/// Record an answer for one submission.
struct SubSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sub: SubRow
    var onEdit: (SubForm) -> Void = { _ in }
    /// Something in it was taken and other journals still have it.
    var onAccepted: () -> Void = {}
    @State private var choosing = false
    @State private var taken: [String] = []
    @State private var confirmDelete = false
    @State private var declining = false
    @State private var kind = ""
    @State private var said = ""
    @State private var remind = true

    var body: some View {
        let kinds = store.replyKinds(sub.id)
        NavigationStack {
            Form {
                Section {
                    Text(sub.titles).font(F.sans(16, .semibold))
                    Text(sub.line).foregroundStyle(P.muted)
                }
                Section(header: ListHeader("Their answer")) {
                    answer("Accepted", "accepted")
                    answer("Declined", "rejected")
                    answer("I withdrew it", "withdrawn")
                    answer("Still waiting", "pending")
                }
                if choosing {
                    Section(header: ListHeader("Which ones did they take?")) {
                        PoemToggles(poems: active.map { PoemChoice(id: $0.id, title: $0.title) }, picked: $taken)
                        Button("Save the acceptance") { accept(taken) }.buttonStyle(PrimaryButtonStyle(wide: true)).disabled(taken.isEmpty)
                    }
                }
                if declining {
                    Section {
                        ForEach(kinds) { k in
                            Button { if k.warm { kind = k.key } else { reply(k.key) } } label: { choice(k.label, on: kind == k.key) }
                        }
                        Button { reply("") } label: { choice("Not sure", on: sub.status == "rejected" && kind.isEmpty) }
                    } header: { ListHeader("What kind of no was it?") } footer: {
                        ListFooter(kinds.first(where: { $0.key == kind && $0.warm })?.plan ?? "Most form letters say they hope to see more of your work. Only count it as asked to see more when they name a poem, say it came close, or tell you to send again.")
                    }
                    if kinds.contains(where: { $0.key == kind && $0.warm }) {
                        Section(header: ListHeader("Worth remembering")) {
                            TextField("A poem they named, or when to send again", text: $said, axis: .vertical).lineLimit(2...6)
                            if sub.canBell { Toggle("Remind me when they open again", isOn: $remind).tint(P.blue) }
                            Button("Save") { reply(kind) }.buttonStyle(PrimaryButtonStyle(wide: true))
                        }
                    }
                }
                if sub.status == "pending" && sub.poems.filter({ !$0.withdrawn }).count > 1 {
                    Section {
                        ForEach(sub.poems.filter { !$0.withdrawn }) { p in
                            Button("Withdraw \"\(p.title)\" only") {
                                store.change("withdraw", sub.id, p.id, store.today)
                                dismiss()
                            }
                        }
                    } header: { ListHeader("One poem at a time") } footer: { ListFooter("For when one poem was taken elsewhere. The rest stay with them.") }
                }
                Section {
                    Button("Remove this submission", role: .destructive) { confirmDelete = true }
                }
            }
            .navigationTitle(sub.journal)
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                kind = sub.replyKind
                said = sub.notes
                declining = sub.status == "rejected"
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Edit") {
                        if let f = store.subForm(sub.id) {
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { onEdit(f) }
                        }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    // Declined, but no kind picked yet: still record the answer.
                    Button("Done") { if declining && (sub.status != "rejected" || kind != sub.replyKind || said != sub.notes) { reply(kind) } else { dismiss() } }
                }
            }
            .confirmationDialog("Remove this submission?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { store.change("removeSub", sub.id); dismiss() }
            }
        }
    }

    private var active: [SubPoem] { sub.poems.filter { !$0.withdrawn } }

    private func accept(_ ids: [String]) {
        let n = Int(store.change("acceptPoems", sub.id, jsonText(ids), store.today) ?? "") ?? 0
        dismiss()
        if n > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { onAccepted() } }
    }

    private func reply(_ kind: String) {
        let warm = kind == "personal" || kind == "invited"
        store.change("setReply", jsonText(ReplyForm(id: sub.id, kind: kind, notes: warm ? said : nil, remind: warm && sub.canBell && remind)), store.today)
        dismiss()
    }

    private func choice(_ label: String, on: Bool) -> some View {
        HStack {
            Text(label).foregroundStyle(P.ink)
            Spacer()
            if on { Image(systemName: "checkmark").foregroundStyle(P.blue) }
        }
    }

    private func answer(_ label: String, _ status: String) -> some View {
        Button {
            if status == "rejected" { choosing = false; declining = true; return }
            declining = false
            if status == "accepted" {
                if active.count > 1 { taken = active.map(\.id); choosing = true } else { accept(active.map(\.id)) }
                return
            }
            store.change("setSubStatus", sub.id, status, store.today)
            dismiss()
        } label: {
            choice(label, on: declining ? status == "rejected" : sub.status == status)
        }
    }
}
