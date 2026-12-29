// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Preserve non-payload user files inside the installation directory across upgrades.
// The installer still stages, promotes and removes directories exactly as upstream does;
// only the deletion of the previous directory keeps entries the previous installation did not own.
#pragma once
#include <windows.h>
#include <algorithm>
#include <string>
#include <vector>
#include "uninstall-data.h"

namespace install_manifest {
constexpr LPCWSTR kManifestName = L".dsh-win7-install-manifest";

inline std::wstring Extended(const std::wstring& path) {
    return L"\\\\?\\" + path;
}

inline DWORD Attributes(const std::wstring& path) {
    return GetFileAttributesW(Extended(path).c_str());
}

inline bool Exists(const std::wstring& path) {
    return Attributes(path) != INVALID_FILE_ATTRIBUTES;
}

inline bool IsDirectory(DWORD attributes) {
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
}

inline bool IsReparse(DWORD attributes) {
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
}

inline bool LessNoCase(const std::wstring& left, const std::wstring& right) {
    return _wcsicmp(left.c_str(), right.c_str()) < 0;
}

// Snapshot a directory's names before visiting so nested changes cannot truncate the walk.
inline DWORD List(const std::wstring& directory, std::vector<std::wstring>& names) {
    names.clear();
    WIN32_FIND_DATAW entry{};
    HANDLE search = FindFirstFileW((Extended(directory) + L"\\*").c_str(), &entry);
    if (search == INVALID_HANDLE_VALUE) {
        const DWORD error = GetLastError();
        return error == ERROR_FILE_NOT_FOUND ? ERROR_SUCCESS : error;
    }
    do {
        if (wcscmp(entry.cFileName, L".") == 0 || wcscmp(entry.cFileName, L"..") == 0) continue;
        names.push_back(entry.cFileName);
    } while (FindNextFileW(search, &entry));
    const DWORD error = GetLastError();
    FindClose(search);
    return error == ERROR_NO_MORE_FILES ? ERROR_SUCCESS : error;
}

inline DWORD EnsureParents(const std::wstring& directory, const std::wstring& relative) {
    std::wstring current = directory;
    for (size_t start = 0;;) {
        const size_t end = relative.find(L'\\', start);
        if (end == std::wstring::npos) break;
        if (end > start) {
            current += L"\\";
            current.append(relative, start, end - start);
            if (!CreateDirectoryW(Extended(current).c_str(), nullptr)) {
                const DWORD error = GetLastError();
                if (error != ERROR_ALREADY_EXISTS) return error;
                const DWORD attributes = Attributes(current);
                if (!IsDirectory(attributes) || IsReparse(attributes)) return ERROR_ALREADY_EXISTS;
            }
        }
        start = end + 1;
    }
    return ERROR_SUCCESS;
}

// Write the relative paths of every entry the installer just staged.
inline DWORD Write(const std::wstring& directory) {
    std::vector<std::wstring> entries;
    std::vector<std::wstring> stack;
    stack.push_back(L"");
    while (!stack.empty()) {
        const std::wstring relative = stack.back();
        stack.pop_back();
        const std::wstring current = relative.empty() ? directory : directory + L"\\" + relative;
        std::vector<std::wstring> names;
        const DWORD listed = List(current, names);
        if (listed) return listed;
        for (const auto& name : names) {
            const std::wstring entry = relative.empty() ? name : relative + L"\\" + name;
            if (relative.empty() && _wcsicmp(name.c_str(), kManifestName) == 0) continue;
            const DWORD attributes = Attributes(current + L"\\" + name);
            if (attributes == INVALID_FILE_ATTRIBUTES) return GetLastError();
            entries.push_back(entry);
            if (IsDirectory(attributes) && !IsReparse(attributes)) stack.push_back(entry);
        }
    }
    std::sort(entries.begin(), entries.end(), LessNoCase);
    std::wstring text(1, static_cast<wchar_t>(0xFEFF));
    for (const auto& entry : entries) {
        text += entry;
        text += L"\r\n";
    }
    const std::wstring manifest = directory + L"\\" + kManifestName;
    HANDLE file = CreateFileW(Extended(manifest).c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return GetLastError();
    const DWORD bytes = static_cast<DWORD>(text.size() * sizeof(wchar_t));
    DWORD written = 0;
    const BOOL ok = WriteFile(file, text.data(), bytes, &written, nullptr);
    const DWORD error = ok && written == bytes ? ERROR_SUCCESS : GetLastError();
    CloseHandle(file);
    if (error) DeleteFileW(Extended(manifest).c_str());
    return error;
}

inline DWORD Read(const std::wstring& directory, std::vector<std::wstring>& entries, bool& present) {
    entries.clear();
    present = false;
    const std::wstring manifest = directory + L"\\" + kManifestName;
    HANDLE file = CreateFileW(Extended(manifest).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        const DWORD error = GetLastError();
        if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND) return ERROR_SUCCESS;
        return error;
    }
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size) || size.QuadPart > 64 * 1024 * 1024) {
        CloseHandle(file);
        return ERROR_FILE_INVALID;
    }
    std::wstring text(static_cast<size_t>(size.QuadPart / sizeof(wchar_t)), L'\0');
    DWORD read = 0;
    const BOOL ok = size.QuadPart == 0 || ReadFile(file, &text[0], static_cast<DWORD>(text.size() * sizeof(wchar_t)), &read, nullptr);
    CloseHandle(file);
    if (!ok) return GetLastError();
    text.resize(read / sizeof(wchar_t));
    size_t offset = 0;
    if (!text.empty() && text[0] == static_cast<wchar_t>(0xFEFF)) offset = 1;
    while (offset < text.size()) {
        size_t end = text.find(L'\n', offset);
        if (end == std::wstring::npos) end = text.size();
        size_t lineEnd = end;
        if (lineEnd > offset && text[lineEnd - 1] == L'\r') --lineEnd;
        if (lineEnd > offset) entries.emplace_back(text, offset, lineEnd - offset);
        offset = end + 1;
    }
    std::sort(entries.begin(), entries.end(), LessNoCase);
    entries.erase(std::unique(entries.begin(), entries.end(), [](const std::wstring& left, const std::wstring& right) {
        return _wcsicmp(left.c_str(), right.c_str()) == 0;
    }), entries.end());
    present = true;
    return ERROR_SUCCESS;
}

// Move entries the previous installation did not own from oldDirectory into newDirectory.
// A legacy installation without a manifest treats every entry the new payload does not name as user data.
inline DWORD Preserve(const std::wstring& oldDirectory, const std::wstring& newDirectory) {
    std::vector<std::wstring> manifest;
    bool hasManifest = false;
    const DWORD readError = Read(oldDirectory, manifest, hasManifest);
    if (readError) return readError;
    std::vector<std::wstring> pending{L""};
    while (!pending.empty()) {
        const std::wstring relative = pending.back();
        pending.pop_back();
        const std::wstring current = relative.empty() ? oldDirectory : oldDirectory + L"\\" + relative;
        std::vector<std::wstring> names;
        const DWORD listed = List(current, names);
        if (listed) return listed;
        for (const auto& name : names) {
            const std::wstring entry = relative.empty() ? name : relative + L"\\" + name;
            if (relative.empty() && _wcsicmp(name.c_str(), kManifestName) == 0) continue;
            const std::wstring source = current + L"\\" + name;
            const DWORD attributes = Attributes(source);
            if (attributes == INVALID_FILE_ATTRIBUTES) return GetLastError();
            const std::wstring target = newDirectory + L"\\" + entry;
            const bool payload = hasManifest
                ? std::binary_search(manifest.begin(), manifest.end(), entry, LessNoCase)
                : Exists(target);
            if (payload) {
                if (IsDirectory(attributes) && !IsReparse(attributes)) pending.push_back(entry);
                continue;
            }
            if (IsDirectory(attributes) && !IsReparse(attributes) && Exists(target)
                && IsDirectory(Attributes(target)) && !IsReparse(Attributes(target))) {
                pending.push_back(entry);
                continue;
            }
            if (Exists(target)) continue;
            const DWORD parents = EnsureParents(newDirectory, entry);
            if (parents) return parents;
            if (!MoveFileExW(Extended(source).c_str(), Extended(target).c_str(), MOVEFILE_COPY_ALLOWED)) {
                const DWORD error = GetLastError();
                if (error == ERROR_ALREADY_EXISTS || error == ERROR_FILE_EXISTS) continue;
                return error;
            }
        }
    }
    return ERROR_SUCCESS;
}

// Preserve user files, then remove the previous payload with the reparse-safe remover.
inline DWORD Finalize(const std::wstring& oldDirectory, const std::wstring& newDirectory) {
    const DWORD preserved = Preserve(oldDirectory, newDirectory);
    if (preserved) return preserved;
    return uninstall_data::RemoveTree(oldDirectory);
}
}
