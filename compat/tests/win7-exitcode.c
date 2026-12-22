// SPDX-License-Identifier: LicenseRef-MITNC-1.0
/*
 * win7-exitcode — start a program on the target machine and report its exit status.
 *
 * Why this exists: when an image cannot be loaded (a DLL is missing, or an imported function does
 * not exist in that Windows version) the process never reaches its own code, and the only evidence
 * is the exit status — 0xC0000135 STATUS_DLL_NOT_FOUND, 0xC0000139 STATUS_ENTRYPOINT_NOT_FOUND.
 * A GUI-subsystem executable prints nothing in that case, and Windows 7's PowerShell cannot ask for
 * the status at all, so we ask the OS directly.
 *
 * usage: win7-exitcode <program> [args...]     waits up to 120s, prints exit=0x…
 */
#include <windows.h>
#include <stdio.h>
#include <string.h>

int main(int argc, char **argv)
{
    STARTUPINFOA si;
    PROCESS_INFORMATION pi;
    char commandLine[4096];
    size_t used = 0;
    DWORD exitCode = 0xFFFFFFFFu;
    int i;

    if (argc < 2) {
        fprintf(stderr, "usage: win7-exitcode <program> [args...]\n");
        return 2;
    }

    commandLine[used++] = '"';
    used += (size_t)snprintf(commandLine + used, sizeof(commandLine) - used, "%s", argv[1]);
    commandLine[used++] = '"';
    for (i = 2; i < argc; i += 1) {
        commandLine[used++] = ' ';
        used += (size_t)snprintf(commandLine + used, sizeof(commandLine) - used, "%s", argv[i]);
        if (used >= sizeof(commandLine) - 2) break;
    }
    commandLine[used] = '\0';

    memset(&si, 0, sizeof(si));
    si.cb = sizeof(si);
    memset(&pi, 0, sizeof(pi));

    if (!CreateProcessA(NULL, commandLine, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
        printf("spawn_failed=%lu\n", (unsigned long)GetLastError());
        printf("command=%s\n", commandLine);
        return 3;
    }

    WaitForSingleObject(pi.hProcess, 120000);
    GetExitCodeProcess(pi.hProcess, &exitCode);
    printf("exit=0x%08X (%u)\n", (unsigned)exitCode, (unsigned)exitCode);
    if (exitCode == STILL_ACTIVE) printf("note: still running after 120s — the app started and stayed up\n");
    else if (exitCode == 0xC0000135u) printf("meaning: STATUS_DLL_NOT_FOUND — a DLL this image imports does not exist\n");
    else if (exitCode == 0xC0000139u) printf("meaning: STATUS_ENTRYPOINT_NOT_FOUND — an imported function is missing on this OS\n");

    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}
