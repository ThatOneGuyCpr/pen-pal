import SwiftUI
import UIKit
import QuickLook

// 1.3: the submission kit, what a journal asks for, withdrawal notes, logging several at once, and the month's plan.

/// Copies text and says so on the button for a moment.
struct CopyButton: View {
    let label: String
    let text: String
    var prominent = false
    @State private var done = false

    var body: some View {
        Button {
            UIPasteboard.general.string = text
            done = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 1_600_000_000)
                done = false
            }
        } label: {
            Label(done ? "Copied" : label, systemImage: done ? "checkmark" : "doc.on.doc").font(F.sans(14.5, .semibold))
        }
        .buttonStyle(.borderless)
        .foregroundStyle(P.blue)
        .frame(minHeight: 36)
    }
}

/// Picks a whole saved group. Shows nothing until there is one.
struct GroupMenu: View {
    @Environment(Store.self) private var store
    var reset: (() -> Void)?
    let use: ([String]) -> Void

    init(reset: (() -> Void)? = nil, use: @escaping ([String]) -> Void) {
        self.reset = reset
        self.use = use
    }

    var body: some View {
        let list = store.groups.filter { !$0.poemIds.isEmpty }
        if !list.isEmpty {
            Menu {
                ForEach(list) { g in Button(g.name) { use(g.poemIds) } }
                if let reset { Button("All ready poems", action: reset) }
            } label: { Label("Use a group", systemImage: "square.stack.3d.up") }
        }
    }
}

/// A list of titles to switch on and off.
struct PoemToggles: View {
    let poems: [PoemChoice]
    @Binding var picked: [String]

    var body: some View {
        ForEach(poems) { p in
            Toggle(p.title, isOn: Binding(get: { picked.contains(p.id) }, set: { on in
                if on { if !picked.contains(p.id) { picked.append(p.id) } } else { picked.removeAll { $0 == p.id } }
            }))
            .tint(P.blue)
        }
    }
}

struct RuleRows: View {
    let rows: [DirFact]
    var body: some View {
        ForEach(rows) { r in
            VStack(alignment: .leading, spacing: 2) {
                Text(r.label).font(F.sans(13)).foregroundStyle(P.muted)
                Text(r.value).font(F.sans(15))
            }
        }
    }
}

// MARK: - sending: the checklist and the letter

struct SendHelpSections: View {
    @Environment(Store.self) private var store
    let journalId: String
    let poemIds: [String]
    var date = ""
    @State private var why = false
    @State private var again: Bool?
    @Environment(\.openURL) private var openURL
    @State private var ticked: Set<String> = []
    @State private var simultaneous: Bool?
    @State private var own: String?

    var body: some View {
        if let h = store.sendHelp(journalId: journalId, poemIds: poemIds, simultaneous: simultaneous, why: why, again: again, date: date.isEmpty ? store.today : date) {
            Section(header: ListHeader("What they ask for")) {
                ForEach(h.asked) { row($0) }
                if !h.usual.isEmpty {
                    Text(h.usualLine).font(F.sans(13)).foregroundStyle(P.muted)
                    ForEach(h.usual) { row($0) }
                }
                ForEach(h.noteLinks) { n in
                    if let url = URL(string: n.link) { Button { openURL(url) } label: { Label("Open \(n.title) in Obsidian", systemImage: "arrow.up.forward.app") } }
                }
            }
            PacketSection(journalId: journalId, poemIds: poemIds, letter: own ?? h.letter)
            Section {
                if !h.missing.isEmpty { Text(h.missing).font(F.sans(14)).foregroundStyle(P.ink2) }
                Toggle("Say it is a simultaneous submission", isOn: Binding(get: { h.simultaneous }, set: { simultaneous = $0; own = nil })).tint(P.blue)
                if h.noSim { Text("They do not take simultaneous submissions.").font(F.sans(13)).foregroundStyle(P.red) }
                if !h.againText.isEmpty {
                    Toggle(isOn: Binding(get: { h.again }, set: { again = $0; own = nil })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Mention their last reply")
                            Text(h.againText).font(F.sans(13)).foregroundStyle(P.muted)
                        }
                    }.tint(P.blue)
                }
                if !h.whyText.isEmpty {
                    Toggle(isOn: Binding(get: { why }, set: { why = $0; own = nil })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Add why this journal")
                            Text(h.whyText).font(F.sans(13)).foregroundStyle(P.muted)
                        }
                    }.tint(P.blue)
                }
                TextField("Cover letter", text: Binding(get: { own ?? h.letter }, set: { own = $0 }), axis: .vertical)
                    .font(F.sans(15)).lineLimit(4...40)
                CopyButton(label: "Copy letter", text: own ?? h.letter)
                if !h.bio.isEmpty { CopyButton(label: "Copy bio only", text: h.bio) }
                if !h.titles.isEmpty { CopyButton(label: "Copy titles", text: h.titles) }
                if !h.subject.isEmpty { CopyButton(label: "Copy subject line", text: h.subject) }
                if own != nil { Button("Start the letter over") { own = nil }.font(F.sans(14.5)) }
            } header: { ListHeader("Cover letter") } footer: {
                if !h.titles.isEmpty { ListFooter("If the form asks for a title: \(h.titles)") }
            }
            .onChange(of: poemIds) { own = nil }
        }
    }

    private func row(_ i: CheckItem) -> some View {
        Button {
            if ticked.contains(i.id) { ticked.remove(i.id) } else { ticked.insert(i.id) }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: ticked.contains(i.id) ? "checkmark.circle.fill" : i.level == "fix" ? "exclamationmark.circle" : "circle")
                    .foregroundStyle(i.level == "fix" && !ticked.contains(i.id) ? P.red : P.blue)
                Text(i.text).font(F.sans(15)).multilineTextAlignment(.leading)
                    .foregroundStyle(ticked.contains(i.id) ? P.muted : i.level == "fix" ? P.red : P.ink)
                    .strikethrough(ticked.contains(i.id))
            }
        }
        .accessibilityAddTraits(ticked.contains(i.id) ? .isSelected : [])
    }
}

// MARK: - withdrawing

struct WithdrawTarget: Identifiable { let key: String; var congrats = false; var id: String { key } }

/// The note for each journal that still has a poem taken elsewhere, and a button for when it is sent.
struct WithdrawSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let target: WithdrawTarget

    var body: some View {
        let items = store.withdrawals(target.key)
        NavigationStack {
            Form {
                if target.congrats {
                    Section {
                        Text("Congratulations").font(F.serif(24))
                        Text("These journals still have work that is now taken. It is good manners to tell them today. Your Desk keeps the list if you would rather do it later.")
                            .font(F.sans(14.5)).foregroundStyle(P.ink2)
                    }
                }
                ForEach(items) { w in
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(w.titles).font(F.sans(16, .semibold))
                            Text(w.how).font(F.sans(14)).foregroundStyle(P.ink2)
                        }
                        Text(w.body).font(F.sans(15)).textSelection(.enabled)
                        CopyButton(label: "Copy note", text: w.body)
                        CopyButton(label: "Copy subject", text: w.subject)
                        if let url = mail(w) { Link(destination: url) { Label("Write it in Mail", systemImage: "envelope") } }
                        if !w.url.isEmpty, let url = URL(string: w.url) { Link(destination: url) { Label("Their page", systemImage: "safari") } }
                        Button("I sent it. Mark withdrawn") {
                            store.change("markWithdrawn", w.key, store.today)
                            if store.withdrawals(target.key).isEmpty { dismiss() }
                        }
                        .buttonStyle(PrimaryButtonStyle(wide: true))
                    } header: { ListHeader(w.name) }
                }
                if items.isEmpty { Text("Nothing left to withdraw.").foregroundStyle(P.muted) }
            }
            .navigationTitle(target.congrats ? "Tell the others" : "Withdraw")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private func mail(_ w: Withdrawal) -> URL? {
        guard !w.email.isEmpty else { return nil }
        var c = URLComponents()
        c.scheme = "mailto"
        c.path = w.email
        c.queryItems = [URLQueryItem(name: "subject", value: w.subject), URLQueryItem(name: "body", value: w.body)]
        return c.url
    }
}

// MARK: - the kit

struct KitRoute: Hashable {}

struct KitView: View {
    @Environment(Store.self) private var store
    @State private var kit = Kit()
    @State private var saved = Kit()
    @State private var loaded = false

    var body: some View {
        let m = store.kit
        Form {
            Section(header: ListHeader("About you")) {
                TextField("Name you publish under", text: $kit.name).textContentType(.name)
                TextField("Email", text: $kit.email).textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Social handles, like Instagram: @you", text: $kit.handles).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            bio("Short bio", "For journals with a tight limit. Aim for 50 words or fewer.", $kit.bioShort)
            bio("Standard bio", "Used unless a journal sets a limit. 50 to 100 words, third person.", $kit.bio)
            bio("Long bio", "For features and readings. Optional.", $kit.bioLong)
            Section {
                TextField("Letter", text: $kit.letter, axis: .vertical).lineLimit(6...40)
                Menu("Add a blank to fill in") {
                    ForEach(m?.fields ?? []) { f in Button("\(f.key)  \(f.label)") { kit.letter += f.key } }
                }
                if let m, kit.letter != m.stock { Button("Use Pen Pal's letter") { kit.letter = m.stock } }
            } header: { ListHeader("Cover letter") } footer: {
                ListFooter("Words in braces are filled in for each journal when you send.")
            }
            Section(header: ListHeader("How it reads")) {
                Text(store.kitPreview(kit)).font(F.sans(14.5)).foregroundStyle(P.ink2)
            }
            Section {} footer: { ListFooter("Saved with your data, so your PCs have it too. Poems themselves are never stored.") }
        }
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .navigationTitle("Submission kit")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { store.change("saveKit", jsonText(kit)); saved = kit }.fontWeight(.semibold).disabled(kit == saved)
            }
        }
        .onAppear {
            if !loaded, let k = m?.kit { kit = k; saved = k; loaded = true }
        }
        .onDisappear { // leaving with something typed keeps it
            if loaded && kit != saved { store.change("saveKit", jsonText(kit)); saved = kit }
        }
    }

    private func bio(_ title: String, _ hint: String, _ text: Binding<String>) -> some View {
        let n = text.wrappedValue.split(whereSeparator: \.isWhitespace).count
        return Section {
            TextField(title, text: text, axis: .vertical).lineLimit(2...20)
        } header: { ListHeader("\(title) (\(n) word\(n == 1 ? "" : "s"))") } footer: { ListFooter(hint) }
    }
}

// MARK: - several at once

struct BatchTarget: Identifiable { var rows: [BatchRow]; let id = UUID() }

struct BatchSheet: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var rows: [BatchRow]
    @State private var sent = Date()
    @State private var common: [String] = []
    @State private var adding = false
    @State private var query = ""

    var body: some View {
        let form = store.batchForm
        let check = store.batchCheck(rows: rows, sentDate: Store.day(sent))
        NavigationStack {
            Form {
                Section {
                    DatePicker("Date sent", selection: $sent, displayedComponents: .date)
                    GroupMenu { setCommon($0) }
                    DisclosureGroup("Same poems to all of them (\(common.count))") {
                        PoemToggles(poems: form?.poems ?? [], picked: Binding(get: { common }, set: setCommon))
                    }
                }
                ForEach($rows) { $row in
                    Section {
                        LabeledContent("Fee paid") { TextField("$0", text: $row.fee).multilineTextAlignment(.trailing).keyboardType(.decimalPad) }
                        DisclosureGroup(title(row, form?.poems ?? [])) { PoemToggles(poems: form?.poems ?? [], picked: $row.poemIds) }
                        if let w = check?.warnings, let i = rows.firstIndex(where: { $0.key == row.key }), i < w.count {
                            ForEach(w[i], id: \.self) { line in
                                Label { Text(line).font(F.sans(14)) } icon: { Image(systemName: "exclamationmark.triangle").foregroundStyle(P.red) }
                            }
                        }
                        Button("Remove", role: .destructive) { let k = row.key; rows.removeAll { $0.key == k } }.font(F.sans(14.5))
                    } header: { ListHeader(row.name) }
                }
                Section {
                    Button { adding = true } label: { Label("Add a journal", systemImage: "plus") }
                } footer: {
                    ListFooter(rows.isEmpty ? "For a night when you sent to a few places. Add each journal, pick what went to it, and save them together." : check?.total ?? "")
                }
            }
            .navigationTitle("Log several")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Log all") {
                        if store.change("logBatch", jsonText(BatchDraft(sentDate: Store.day(sent), rows: rows)), store.today) != nil { dismiss() }
                    }
                    .fontWeight(.semibold).disabled(!(check?.ready ?? false))
                }
            }
            .sheet(isPresented: $adding) { picker(form?.journals ?? []) }
        }
    }

    private func picker(_ all: [BatchChoice]) -> some View {
        let have = Set(rows.map(\.key))
        let list = all.filter { !have.contains($0.key) && (query.isEmpty || $0.name.localizedCaseInsensitiveContains(query)) }
        return NavigationStack {
            List {
                ForEach([true, false], id: \.self) { mine in
                    let part = list.filter { $0.mine == mine }
                    if !part.isEmpty {
                        Section(header: ListHeader(mine ? "Your journals" : "From the directory")) {
                            ForEach(part) { j in
                                Button {
                                    rows.append(BatchRow(key: j.key, name: j.name, fee: j.fee, poemIds: common))
                                    query = ""
                                    adding = false
                                } label: { Text(j.name).foregroundStyle(P.ink) }
                            }
                        }
                    }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Journal name")
            .navigationTitle("Add a journal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { adding = false } } }
        }
    }

    private func setCommon(_ new: [String]) {
        let added = new.filter { !common.contains($0) }, gone = common.filter { !new.contains($0) }
        common = new
        for i in rows.indices {
            rows[i].poemIds.removeAll { gone.contains($0) }
            rows[i].poemIds += added.filter { !rows[i].poemIds.contains($0) }
        }
    }

    private func title(_ row: BatchRow, _ poems: [PoemChoice]) -> String {
        let t = poems.filter { row.poemIds.contains($0.id) }.map(\.title)
        return t.isEmpty ? "Pick the poems" : t.joined(separator: ", ")
    }
}

// MARK: - the month's plan

struct PlanRoute: Hashable {}
struct PlanSend: Identifiable { let id: String; let poemIds: [String] }

struct PlanView: View {
    @Environment(Store.self) private var store
    @State private var ask = PlanAsk()
    @State private var send: PlanSend?
    @State private var batch: BatchTarget?
    @State private var message = ""

    var body: some View {
        let p = store.planModel(ask)
        List {
            if let p {
                Section {
                    Picker("Month", selection: Binding(get: { p.month }, set: { ask.month = $0; ask.budget = "" })) {
                        ForEach(p.months) { m in Text(m.label).tag(m.key) }
                    }
                    Stepper("Submissions: \(p.count)", value: Binding(get: { p.count }, set: { save(["count": "\($0)"]) }), in: 1...30)
                    Stepper("Poems in each: \(p.perPacket)", value: Binding(get: { p.perPacket }, set: { ask.group = ""; save(["perPacket": "\($0)"]) }), in: 1...10)
                    LabeledContent("Fee budget") {
                        TextField(p.budgetHint, text: $ask.budget).multilineTextAlignment(.trailing).keyboardType(.decimalPad)
                    }
                    Toggle("Free journals only", isOn: Binding(get: { p.freeOnly }, set: { save(["freeOnly": $0 ? "true" : "false"]) })).tint(P.blue)
                    GroupMenu(reset: ask.poemIds == nil ? nil : { ask.poemIds = nil; ask.group = "" }) { ask.poemIds = $0; ask.group = "on" }
                    DisclosureGroup("Poems to send (\(p.using.count))") {
                        PoemToggles(poems: p.poems, picked: Binding(get: { p.using }, set: { ask.poemIds = $0; ask.group = "" }))
                    }
                    DisclosureGroup(p.focus.isEmpty ? "Favor journals looking for..." : "Favoring \(p.allFocus.filter { p.focus.contains($0.key) }.map(\.label).joined(separator: ", "))") {
                        ForEach(p.allFocus) { f in
                            Toggle(f.label, isOn: Binding(get: { p.focus.contains(f.key) }, set: { on in
                                let next = on ? p.focus + [f.key] : p.focus.filter { $0 != f.key }
                                save(["focus": jsonText(next)])
                            })).tint(P.blue)
                        }
                    }
                } footer: {
                    ListFooter("Pen Pal mixes a few long shots with places that answer fast, stays inside your budget and spreads your poems around. Nothing is logged until you say so. Journals only for certain writers are left out unless you favor that group.")
                }
                .listRowBackground(P.panel)

                Section {
                    if !p.sentLine.isEmpty { Text(p.sentLine).font(F.sans(14)).foregroundStyle(P.ink2) }
                    if !p.emptyLine.isEmpty { Text(p.emptyLine).font(F.sans(14)).foregroundStyle(P.muted) }
                    ForEach(p.picks) { x in pick(x) }
                } header: {
                    ListHeader(p.picks.isEmpty ? "Suggestions" : "Suggested for \(p.monthName): \(p.summary)")
                } footer: {
                    VStack(alignment: .leading, spacing: 8) {
                        if !p.footer.isEmpty { ListFooter(p.footer) }
                        if !ask.skip.isEmpty { Button("Bring back the \(ask.skip.count) you passed on") { ask.skip = [] }.font(F.sans(13.5)) }
                    }
                }
                .listRowBackground(P.panel)

                if !p.picks.isEmpty {
                    Section {
                        Button("Add all to my journals") {
                            let n = store.change("addPlanned", jsonText(p.picks.filter { $0.journalId.isEmpty }.map(\.dirId)), store.today) ?? "0"
                            message = n == "0" ? "They are all in your journals already." : "Added \(n). Their dates now show on your Desk."
                        }
                        let open = p.picks.filter(\.openNow)
                        if !open.isEmpty {
                            Button("Log these as sent") {
                                batch = BatchTarget(rows: open.map { BatchRow(key: $0.journalId.isEmpty ? "d:" + $0.dirId : "j:" + $0.journalId, name: $0.name, fee: $0.fee, poemIds: $0.poemIds) })
                            }
                        }
                        if !message.isEmpty { Text(message).font(F.sans(14)).foregroundStyle(P.muted) }
                    }
                    .listRowBackground(P.panel)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(P.bg)
        .navigationTitle("Plan the month")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $send) { t in SendSheet(journalId: t.id, poemIds: t.poemIds) }
        .sheet(item: $batch) { b in BatchSheet(rows: b.rows) }
    }

    private func pick(_ x: PlanPick) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(x.name).font(F.serif(19))
                Spacer()
                Text(x.sendBy).font(F.mono(12)).foregroundStyle(P.muted)
            }
            HStack(spacing: 6) {
                Chip(text: x.kind, tone: x.quick ? "blue" : "gray")
                Chip(text: x.feeLine)
            }
            if !x.reasons.isEmpty { Text(x.reasons).font(F.sans(13.5)).foregroundStyle(P.muted) }
            Text(x.titles).font(F.sans(14.5))
            if !x.notes.isEmpty { Text(x.notes).font(F.sans(13.5)).foregroundStyle(P.muted) }
            HStack(spacing: 18) {
                if x.openNow {
                    Button("Send") {
                        let id = x.journalId.isEmpty ? store.change("addFromDirectory", x.dirId, store.today) ?? "" : x.journalId
                        if !id.isEmpty { send = PlanSend(id: id, poemIds: x.poemIds) }
                    }
                }
                Button("Not this one") { ask.skip.append(x.key) }
                if let url = URL(string: x.url), !x.url.isEmpty { Link("Guidelines", destination: url) }
            }
            .buttonStyle(.borderless)
            .font(F.sans(14.5, .semibold))
            .foregroundStyle(P.blue)
            .frame(minHeight: 36)
        }
        .padding(.vertical, 4)
    }

    /// Values are JSON already.
    private func save(_ fields: [String: String]) {
        store.change("savePlan", "{" + fields.map { "\"\($0.key)\":\($0.value)" }.joined(separator: ",") + "}")
    }
}

// MARK: - format rules on the journal form

struct RulesSection: View {
    @Environment(Store.self) private var store
    @Binding var rules: JRules
    var directorySays = ""

    var body: some View {
        let c = store.ruleChoices
        Section {
            DisclosureGroup("How they want it sent") {
                choice("Send by", $rules.via, c?.via ?? [])
                if rules.via == "email" || !rules.sendTo.isEmpty {
                    TextField("Email address", text: $rules.sendTo).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                TextField("Subject line they ask for", text: $rules.subject)
                choice("Cover letter", $rules.letterIn, c?.letterIn ?? [])
                field("Font", "Times New Roman", $rules.font)
                field("Size", "12", $rules.size)
                choice("Spacing", $rules.spacing, c?.spacing ?? [])
                choice("Files", $rules.files, c?.files ?? [])
                ForEach(c?.types ?? [], id: \.self) { t in
                    Toggle("Takes .\(t)", isOn: Binding(get: { rules.types.contains(t) }, set: { on in
                        if on { rules.types.append(t) } else { rules.types.removeAll { $0 == t } }
                    })).tint(P.blue)
                }
                yesNo("Reads blind", $rules.blind)
                yesNo("Name on every page", $rules.nameOnPages)
                number("Bio limit (words)", $rules.bioWords)
                number("Most pages in all", $rules.maxPages)
                number("Most pages per poem", $rules.pagesPerPoem)
                number("Most lines per poem", $rules.maxLines)
                yesNo("Prefers short poems", $rules.short)
                TextField("Issues, like Jun: fall, winter; Dec: spring, summer", text: $rules.issues, axis: .vertical)
                TextField("How to withdraw a poem", text: $rules.withdraw, axis: .vertical)
                TextField("Anything else they ask for", text: $rules.other, axis: .vertical)
            }
        } footer: {
            ListFooter("Copied from their guidelines, these become your checklist when you send." + (directorySays.isEmpty ? "" : " Anything left blank uses the directory: \(directorySays)."))
        }
    }

    private func choice(_ label: String, _ value: Binding<String>, _ list: [KeyLabel]) -> some View {
        Picker(label, selection: value) {
            Text("Not stated").tag("")
            ForEach(list) { x in Text(x.label).tag(x.key) }
        }
    }
    private func yesNo(_ label: String, _ value: Binding<String>) -> some View {
        Picker(label, selection: value) {
            Text("Not stated").tag("unknown")
            Text("Yes").tag("yes")
            Text("No").tag("no")
        }
    }
    private func field(_ label: String, _ hint: String, _ value: Binding<String>) -> some View {
        LabeledContent(label) { TextField(hint, text: value).multilineTextAlignment(.trailing) }
    }
    private func number(_ label: String, _ value: Binding<String>) -> some View {
        LabeledContent(label) { TextField("None", text: value).multilineTextAlignment(.trailing).keyboardType(.numberPad) }
    }
}

// MARK: - the Word file

/// Puts the picked poems into a Word file in this journal's format, straight from their notes.
struct PacketSection: View {
    @Environment(Store.self) private var store
    let journalId: String
    let poemIds: [String]
    let letter: String
    /// The build's screenshots: "packet" makes the file, "packetlook" also opens it.
    var demo = ""
    @State private var texts: [String: String]?
    @State private var packet: Packet?
    @State private var urls: [URL] = []
    @State private var header: Bool?
    @State private var numbers: Bool?
    @State private var reading = false
    @State private var problem = ""
    @State private var preview: URL?

    var body: some View {
        Section {
            if store.vault == nil {
                Text("Choose your Obsidian vault in Settings and Pen Pal can put these poems into a Word file in this journal's format.").font(F.sans(14)).foregroundStyle(P.ink2)
            } else if poemIds.isEmpty {
                Text("Pick the poems first.").font(F.sans(14)).foregroundStyle(P.muted)
            } else {
                Button { read() } label: { Label(reading ? "Reading your notes…" : packet == nil ? "Make the Word file" : "Read the notes again", systemImage: "doc.richtext") }.disabled(reading)
            }
            if !problem.isEmpty { Text(problem).font(F.sans(14)).foregroundStyle(P.red) }
            if let k = packet {
                ForEach(k.warn, id: \.self) { w in
                    Label { Text(w).font(F.sans(14)) } icon: { Image(systemName: "exclamationmark.triangle").foregroundStyle(P.red) }
                }
                if !urls.isEmpty {
                    if !k.blind { Toggle("Name and email on every page", isOn: Binding(get: { k.header }, set: { header = $0; build() })).tint(P.blue) }
                    Toggle("Page numbers", isOn: Binding(get: { k.numbers }, set: { numbers = $0; build() })).tint(P.blue)
                    ForEach(urls, id: \.self) { u in
                        Button { preview = u } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Label("Look at \(u.lastPathComponent)", systemImage: "eye")
                                Text(k.line).font(F.sans(13)).foregroundStyle(P.muted)
                            }
                        }
                    }
                    if k.numbers { Text("The preview shows the page number right under the poem. In Word it is at the bottom of the page.").font(F.sans(13)).foregroundStyle(P.muted) }
                    ShareLink(items: urls) { Label(urls.count == 1 ? "Save or share the file" : "Save or share \(urls.count) files", systemImage: "square.and.arrow.up") }
                    if !k.text.isEmpty { CopyButton(label: "Copy the poems", text: k.text) }
                }
            }
        } header: { ListHeader("Word file") } footer: {
            ListFooter(packet?.blind == true ? "They read blind, so your name is not in the file, its name or its properties. If you edit it in Word, clear Author again before you send."
                       : "The poems come from your notes and go into the file. Pen Pal keeps no copy, so save the file before you close this. Read it through against your note before you send it.")
        }
        .quickLookPreview($preview)
        .onAppear { if demo.hasPrefix("packet"), packet == nil { read() } }
        .onChange(of: poemIds) { texts = nil; packet = nil; urls = []; Store.clearPackets() }
    }

    private func read() {
        reading = true
        problem = ""
        let ids = poemIds
        Task {
            let found = await store.packetTexts(ids)
            reading = false
            guard ids == poemIds else { return }
            texts = found
            build()
            if demo == "packetlook" { preview = urls.first }
        }
    }

    private func build() {
        guard let texts else { return }
        packet = store.packet(PacketForm(journalId: journalId, poemIds: poemIds, header: header, numbers: numbers, letter: letter), texts: texts)
        do { urls = try packet.map { $0.files.isEmpty ? [] : try store.writePacket($0) } ?? [] } catch {
            urls = []
            problem = "Could not make the file: \(error.localizedDescription)"
        }
    }
}
