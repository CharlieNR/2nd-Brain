import Appwrite
import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

// MARK: - Model + service

struct AttachmentInfo: Identifiable, Hashable {
    let id: String
    let name: String
    let mimeType: String
    let size: Int

    var isImage: Bool { mimeType.hasPrefix("image/") && mimeType != "image/svg+xml" }
    var symbol: String {
        if isImage { return "photo" }
        if mimeType == "application/pdf" { return "doc.richtext" }
        if mimeType.hasPrefix("text/") || mimeType.contains("json") { return "doc.text" }
        if mimeType.hasPrefix("video/") { return "film" }
        if mimeType.hasPrefix("audio/") { return "waveform" }
        if mimeType.contains("zip") { return "doc.zipper" }
        return "doc"
    }
    var sizeText: String { ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file) }
}

enum Files {
    private static var infoCache: [String: AttachmentInfo] = [:]
    private static var dataCache = NSCache<NSString, NSData>()

    static func info(_ id: String) async throws -> AttachmentInfo {
        if let hit = infoCache[id] { return hit }
        let f = try await Backend.storage.getFile(bucketId: Backend.bucketId, fileId: id)
        let info = AttachmentInfo(id: f.id, name: f.name, mimeType: f.mimeType, size: f.sizeOriginal)
        infoCache[id] = info
        return info
    }

    static func data(_ id: String) async throws -> Data {
        if let hit = dataCache.object(forKey: id as NSString) { return hit as Data }
        let buffer = try await Backend.storage.getFileDownload(bucketId: Backend.bucketId, fileId: id)
        let data = Data(buffer.readableBytesView)
        dataCache.setObject(data as NSData, forKey: id as NSString)
        return data
    }

    /// Writes the file to a temp folder so Quick Look / Share can open it.
    static func localURL(_ info: AttachmentInfo) async throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("attachments/\(info.id)", isDirectory: true)
        let url = dir.appendingPathComponent(info.name)
        if FileManager.default.fileExists(atPath: url.path) { return url }
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try await data(info.id).write(to: url)
        return url
    }

    static func upload(data: Data, filename: String, mimeType: String) async throws -> AttachmentInfo {
        guard let uid = Backend.userId else { throw BrainError.message("Not signed in.") }
        let perms = [Permission.read(Role.user(uid)), Permission.update(Role.user(uid)), Permission.delete(Role.user(uid))]
        do {
            let f = try await Backend.storage.createFile(bucketId: Backend.bucketId, fileId: ID.unique(),
                                                         file: InputFile.fromData(data, filename: filename, mimeType: mimeType),
                                                         permissions: perms)
            let info = AttachmentInfo(id: f.id, name: f.name, mimeType: f.mimeType.isEmpty ? mimeType : f.mimeType, size: f.sizeOriginal)
            infoCache[info.id] = info
            dataCache.setObject(data as NSData, forKey: info.id as NSString)
            return info
        } catch {
            throw BrainError.message(BrainError.describe(error))
        }
    }

    static func delete(_ id: String) async {
        _ = try? await Backend.storage.deleteFile(bucketId: Backend.bucketId, fileId: id)
        infoCache[id] = nil
        dataCache.removeObject(forKey: id as NSString)
    }

    static func mimeType(for url: URL) -> String {
        UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    }
}

// MARK: - Cross-platform image

#if os(macOS)
typealias PlatformImage = NSImage
extension Image {
    init(platformImage: NSImage) { self.init(nsImage: platformImage) }
}
#else
typealias PlatformImage = UIImage
extension Image {
    init(platformImage: UIImage) { self.init(uiImage: platformImage) }
}
#endif

// MARK: - Detail view section

struct AttachmentsSection: View {
    let ids: [String]
    @State private var infos: [AttachmentInfo] = []
    @State private var preview: URL?
    @State private var error: String?

    private var images: [AttachmentInfo] { infos.filter(\.isImage) }
    private var files: [AttachmentInfo] { infos.filter { !$0.isImage } }

    var body: some View {
        if !ids.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                Label("Attachments (\(ids.count))", systemImage: "paperclip").font(.headline)
                if !images.isEmpty {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 10)], spacing: 10) {
                        ForEach(images) { info in
                            AttachmentThumbnail(info: info).onTapGesture { open(info) }
                        }
                    }
                }
                ForEach(files) { info in
                    Button { open(info) } label: { AttachmentRow(info: info) }.buttonStyle(.plain)
                }
                if let error { Text(error).font(.caption).foregroundStyle(.red) }
            }
            .task(id: ids) { await load() }
            .quickLookPreview($preview)
        }
    }

    private func load() async {
        var out: [AttachmentInfo] = []
        for id in ids {
            if let info = try? await Files.info(id) { out.append(info) }
        }
        infos = out
    }

    private func open(_ info: AttachmentInfo) {
        Task {
            do { preview = try await Files.localURL(info) } catch { self.error = BrainError.describe(error) }
        }
    }
}

struct AttachmentThumbnail: View {
    let info: AttachmentInfo
    @State private var image: PlatformImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 10).fill(.quaternary)
            if let image {
                Image(platformImage: image).resizable().scaledToFill()
            } else {
                ProgressView()
            }
        }
        .frame(height: 140)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .contentShape(Rectangle())
        .help(info.name)
        .task(id: info.id) {
            if let data = try? await Files.data(info.id) { image = PlatformImage(data: data) }
        }
    }
}

struct AttachmentRow: View {
    let info: AttachmentInfo
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: info.symbol).font(.title3).foregroundStyle(.tint).frame(width: 28)
            VStack(alignment: .leading) {
                Text(info.name).lineLimit(1)
                Text(info.sizeText).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Image(systemName: "eye").foregroundStyle(.secondary)
        }
        .padding(10)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
        .contentShape(Rectangle())
    }
}

// MARK: - Editor section

struct AttachmentEditor: View {
    @Binding var ids: [String]
    /// Files uploaded during this edit, so Cancel can clean them up.
    @Binding var uploadedThisSession: [String]
    @State private var infos: [String: AttachmentInfo] = [:]
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var importing = false
    @State private var uploading = 0
    @State private var error: String?

    var body: some View {
        Section {
            ForEach(ids, id: \.self) { id in
                HStack {
                    if let info = infos[id] {
                        Image(systemName: info.symbol).foregroundStyle(.tint)
                        Text(info.name).lineLimit(1)
                        Spacer()
                        Text(info.sizeText).font(.caption).foregroundStyle(.secondary)
                    } else {
                        ProgressView().controlSize(.small)
                        Text("Loading…").foregroundStyle(.secondary)
                        Spacer()
                    }
                    Button(role: .destructive) { remove(id) } label: { Image(systemName: "minus.circle.fill") }
                        .buttonStyle(.borderless)
                        .foregroundStyle(.red)
                }
            }
            if uploading > 0 {
                HStack { ProgressView().controlSize(.small); Text("Uploading \(uploading)…").foregroundStyle(.secondary) }
            }
            HStack {
                PhotosPicker(selection: $photoItems, maxSelectionCount: 10, matching: .images) {
                    Label("Add Photos", systemImage: "photo.badge.plus")
                }
                Spacer()
                Button { importing = true } label: { Label("Add Files", systemImage: "doc.badge.plus") }
            }
            .buttonStyle(.borderless)
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
        } header: {
            Text("Attachments")
        } footer: {
            Text("Images and files are stored privately with this memory. Claude can view images and read text files.")
        }
        .task(id: ids) {
            for id in ids where infos[id] == nil {
                if let info = try? await Files.info(id) { infos[id] = info }
            }
        }
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            for item in items { Task { await upload(photo: item) } }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls): for url in urls { Task { await upload(file: url) } }
            case .failure(let e): error = e.localizedDescription
            }
        }
    }

    private func remove(_ id: String) {
        ids.removeAll { $0 == id }
        if uploadedThisSession.contains(id) {
            uploadedThisSession.removeAll { $0 == id }
            Task { await Files.delete(id) }
        }
    }

    private func upload(photo item: PhotosPickerItem) async {
        uploading += 1
        defer { uploading -= 1 }
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else { return }
            let type = item.supportedContentTypes.first ?? .jpeg
            let ext = type.preferredFilenameExtension ?? "jpg"
            let name = "Photo \(Date().formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false)).replacingOccurrences(of: ":", with: "-")).\(ext)"
            await finish(try await Files.upload(data: data, filename: name, mimeType: type.preferredMIMEType ?? "image/jpeg"))
        } catch {
            self.error = BrainError.describe(error)
        }
    }

    private func upload(file url: URL) async {
        uploading += 1
        defer { uploading -= 1 }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        do {
            let data = try Data(contentsOf: url)
            guard data.count <= 30_000_000 else { throw BrainError.message("\(url.lastPathComponent) is larger than 30 MB.") }
            await finish(try await Files.upload(data: data, filename: url.lastPathComponent, mimeType: Files.mimeType(for: url)))
        } catch {
            self.error = BrainError.describe(error)
        }
    }

    @MainActor private func finish(_ info: AttachmentInfo) {
        infos[info.id] = info
        ids.append(info.id)
        uploadedThisSession.append(info.id)
    }
}
