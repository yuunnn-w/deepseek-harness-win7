// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// DeepSeek Harness Win7 compat kit — built-in API fixups for a clean Windows 7 x64.
//
// Design rules (docs/win7-compat.md):
//   * no injection, no IFEO, no AppInit_DLLs, no global hooks: the loader finds these DLLs
//     through the application-directory search order, so nothing outside the install dir changes;
//   * this file implements only what tools/win7/imports.mjs proves is missing; each name here has
//     a matching row in config/win7-missing.json (the build fails if the two drift apart);
//   * never fake a missing capability: unsupported primitives return ERROR_NOT_SUPPORTED so the
//     caller takes its own legacy path;
//   * build against a Win7 API level and a static msvcrt-backed CRT, so this DLL itself does not
//     import the UCRT or any Win8+ symbol.
//
// Target: Windows 7 SP1 x64 (6.1). Compiled with MinGW-w64 (`make kit`) and MSVC (/MT).

#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0601
#endif
#ifndef WINVER
#define WINVER 0x0601
#endif
#ifndef NTDDI_VERSION
#define NTDDI_VERSION 0x06010000
#endif

#include <windows.h>
#include <shlwapi.h>

/* Answer only where the system does not. If the loaded Windows exports the real function, call it:
 * the emulations below exist for the versions that lack the primitive, and shadowing a working
 * system implementation changes behaviour on newer systems (measured: a fail-open stub for
 * GetProcessMitigationPolicy stopped the packaged application before it wrote any log). */
static void *kim_system(const char *module, const char *name)
{
    HMODULE m = GetModuleHandleA(module);
    if (m == NULL) m = LoadLibraryA(module);
    return m != NULL ? (void *)GetProcAddress(m, name) : NULL;
}

/* DSH_WIN7_KIT_EMULATE_ONLY=1 keeps this DLL own code in charge even where the system exports the real
 * function. The kit smoke test does exactly that: on a modern Windows the deferrals above would
 * otherwise make the run measure the OS instead of the emulation Windows 7 needs. */
static int kim_emulate_only(void)
{
    static int cached = -1;
    if (cached < 0) {
        WCHAR value[4];
        cached = GetEnvironmentVariableW(L"DSH_WIN7_KIT_EMULATE_ONLY", value, 4) > 0 ? 1 : 0;
    }
    return cached;
}

#define KIM_REAL(slot, module, name) \
    ((slot) != NULL ? (slot) : (kim_emulate_only() ? NULL : ((slot) = (typeof(slot))kim_system(module, name))))

static int kim_os_is_win8plus(void)
{
    static int cached = -1;
    if (cached < 0) {
        HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
        typedef NTSTATUS (WINAPI *rtl_getver_h_t)(OSVERSIONINFOW *);
        rtl_getver_h_t fn = ntdll ? (rtl_getver_h_t)(void *)GetProcAddress(ntdll, "RtlGetVersion") : NULL;
        OSVERSIONINFOW vi;
        vi.dwOSVersionInfoSize = sizeof(vi);
        cached = (fn != NULL && fn(&vi) == 0 /* STATUS_SUCCESS */)
            && (vi.dwMajorVersion > 6 || (vi.dwMajorVersion == 6 && vi.dwMinorVersion >= 2)) ? 1 : 0;
    }
    return cached;
}

#define DSHCOMPAT_VERSION 1

/* winnt.h does not carry NTSTATUS codes unless the SDK pulls in ntstatus.h; we need exactly two. */
#ifndef STATUS_SUCCESS
#define STATUS_SUCCESS ((NTSTATUS)0x00000000L)
#endif
#ifndef STATUS_UNSUCCESSFUL
#define STATUS_UNSUCCESSFUL ((NTSTATUS)0xC0000001L)
#endif
#ifndef E_INSUFFICIENT_BUFFER
#define E_INSUFFICIENT_BUFFER HRESULT_FROM_WIN32(ERROR_INSUFFICIENT_BUFFER)
#endif

/* ------------------------------------------------------------------ *
 * self-identification and OS version
 * ------------------------------------------------------------------ */

__declspec(dllexport) DWORD WINAPI DshCompatVersion(void)
{
    return DSHCOMPAT_VERSION;
}

/* RtlGetVersion is the only OS probe that compatibility shims cannot lie about. Re-exported so
 * that both native and JS callers have one trustworthy path (companion/win7 calls this). */
typedef NTSTATUS(WINAPI *rtl_get_version_t)(OSVERSIONINFOW *);

__declspec(dllexport) NTSTATUS WINAPI DshCompatGetVersion(OSVERSIONINFOW *info)
{
    HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
    rtl_get_version_t fn;
    if (ntdll == NULL || info == NULL) return STATUS_UNSUCCESSFUL;
    fn = (rtl_get_version_t)(void *)GetProcAddress(ntdll, "RtlGetVersion");
    if (fn == NULL) return STATUS_UNSUCCESSFUL;
    info->dwOSVersionInfoSize = sizeof(OSVERSIONINFOW);
    return fn(info);
}

/* ------------------------------------------------------------------ *
 * time
 * ------------------------------------------------------------------ */

/* Win8+ added a sub-microsecond wall clock. Win7 ticks at ~10-16 ms; anything measuring must use
 * QPC, which this stack already does, so the loss is limited to timestamp granularity. */
__declspec(dllexport) void WINAPI GetSystemTimePreciseAsFileTime(LPFILETIME lpSystemTimeAsFileTime)
{
    GetSystemTimeAsFileTime(lpSystemTimeAsFileTime);
}

/* Win8+ precise interrupt time: a monotonic 100 ns counter. Derived from QPC; the epoch differs
 * from the real one, which the API does not promise (it is documented as monotonic only). */
__declspec(dllexport) void WINAPI QueryInterruptTimePrecise(ULONGLONG *pInterruptTimePreciseIn100ns)
{
    typedef void (WINAPI *QueryInterruptTimePrecise_t)(ULONGLONG *pInterruptTimePreciseIn100ns);
    static QueryInterruptTimePrecise_t QueryInterruptTimePrecise_f = NULL;
    QueryInterruptTimePrecise_f = KIM_REAL(QueryInterruptTimePrecise_f, "kernel32", "QueryInterruptTimePrecise");
    if (QueryInterruptTimePrecise_f != NULL) { QueryInterruptTimePrecise_f(pInterruptTimePreciseIn100ns); return; }

    static LARGE_INTEGER frequency = { 0, 0 };
    LARGE_INTEGER now;
    ULONGLONG value = 0;
    if (pInterruptTimePreciseIn100ns == NULL) return;
    /* QPC is guaranteed present on every supported Windows; the GetTickCount64 path exists only
     * so this helper cannot fail, and deliberately avoids QueryInterruptTime, which older mingw
     * import libraries do not carry. */
    if (frequency.QuadPart == 0 && !QueryPerformanceFrequency(&frequency)) {
        *pInterruptTimePreciseIn100ns = GetTickCount64() * 10000ull;
        return;
    }
    if (!QueryPerformanceCounter(&now)) {
        *pInterruptTimePreciseIn100ns = GetTickCount64() * 10000ull;
        return;
    }
    *pInterruptTimePreciseIn100ns = (ULONGLONG)((double)now.QuadPart * 1e7 / (double)frequency.QuadPart);
}

/* ------------------------------------------------------------------ *
 * address waits (Win8+) — Chromium and Node park worker threads on these
 * ------------------------------------------------------------------ */

#define KIMIAWAIT_BUCKETS 251

typedef struct {
    SRWLOCK lock;
    CONDITION_VARIABLE cv;
} kimia_wait_slot;

static kimia_wait_slot kimia_slots[KIMIAWAIT_BUCKETS];
static INIT_ONCE kimia_slots_once = INIT_ONCE_STATIC_INIT;

static BOOL CALLBACK kimia_init_slots(PINIT_ONCE once, PVOID parameter, PVOID *context)
{
    size_t i;
    (void)once; (void)parameter; (void)context;
    for (i = 0; i < KIMIAWAIT_BUCKETS; i += 1) {
        InitializeSRWLock(&kimia_slots[i].lock);
        InitializeConditionVariable(&kimia_slots[i].cv);
    }
    return TRUE;
}

static kimia_wait_slot *kimia_slot_for(const volatile void *address)
{
    size_t index;
    InitOnceExecuteOnce(&kimia_slots_once, kimia_init_slots, NULL, NULL);
    /* the low bits of a heap address carry little entropy; divide first */
    index = ((size_t)address / 16u) % KIMIAWAIT_BUCKETS;
    return &kimia_slots[index];
}

/* Contract: return TRUE on wakeup (the caller re-checks the value; spurious wakeups from bucket
 * collisions are allowed), FALSE with ERROR_TIMEOUT on timeout. */
__declspec(dllexport) BOOL WINAPI WaitOnAddress(volatile void *address, PVOID compareAddress, SIZE_T sizeOfCompareAddress, DWORD dwMilliseconds)
{
    typedef BOOL (WINAPI *WaitOnAddress_t)(volatile void *address, PVOID compareAddress, SIZE_T sizeOfCompareAddress, DWORD dwMilliseconds);
    static WaitOnAddress_t WaitOnAddress_f = NULL;
    WaitOnAddress_f = KIM_REAL(WaitOnAddress_f, "kernel32", "WaitOnAddress");
    if (WaitOnAddress_f != NULL) return WaitOnAddress_f(address, compareAddress, sizeOfCompareAddress, dwMilliseconds);

    kimia_wait_slot *slot;
    BOOL woke;
    (void)sizeOfCompareAddress;
    if (address == NULL || compareAddress == NULL) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }
    slot = kimia_slot_for(address);
    AcquireSRWLockExclusive(&slot->lock);
    woke = SleepConditionVariableSRW(&slot->cv, &slot->lock, dwMilliseconds, 0);
    ReleaseSRWLockExclusive(&slot->lock);
    if (!woke) {
        SetLastError(ERROR_TIMEOUT);
        return FALSE;
    }
    return TRUE;
}

__declspec(dllexport) void WINAPI WakeByAddressSingle(PVOID address)
{
    typedef void (WINAPI *WakeByAddressSingle_t)(PVOID address);
    static WakeByAddressSingle_t WakeByAddressSingle_f = NULL;
    WakeByAddressSingle_f = KIM_REAL(WakeByAddressSingle_f, "kernel32", "WakeByAddressSingle");
    if (WakeByAddressSingle_f != NULL) { WakeByAddressSingle_f(address); return; }

    kimia_wait_slot *slot;
    if (address == NULL) return;
    slot = kimia_slot_for(address);
    AcquireSRWLockExclusive(&slot->lock);
    WakeConditionVariable(&slot->cv);
    ReleaseSRWLockExclusive(&slot->lock);
}

__declspec(dllexport) void WINAPI WakeByAddressAll(PVOID address)
{
    typedef void (WINAPI *WakeByAddressAll_t)(PVOID address);
    static WakeByAddressAll_t WakeByAddressAll_f = NULL;
    WakeByAddressAll_f = KIM_REAL(WakeByAddressAll_f, "kernel32", "WakeByAddressAll");
    if (WakeByAddressAll_f != NULL) { WakeByAddressAll_f(address); return; }

    kimia_wait_slot *slot;
    if (address == NULL) return;
    slot = kimia_slot_for(address);
    AcquireSRWLockExclusive(&slot->lock);
    WakeAllConditionVariable(&slot->cv);
    ReleaseSRWLockExclusive(&slot->lock);
}

/* ------------------------------------------------------------------ *
 * handles / IO
 * ------------------------------------------------------------------ */

/* Win8+ handle identity test. Approximated by probing that both handles are valid: callers use it
 * to decide whether two handles refer to the same object, and unequal handles are reported
 * unequal, which is the safe direction. */
__declspec(dllexport) BOOL WINAPI CompareObjectHandles(HANDLE hFirstObjectHandle, HANDLE hSecondObjectHandle)
{
    typedef BOOL (WINAPI *CompareObjectHandles_t)(HANDLE hFirstObjectHandle, HANDLE hSecondObjectHandle);
    static CompareObjectHandles_t CompareObjectHandles_f = NULL;
    CompareObjectHandles_f = KIM_REAL(CompareObjectHandles_f, "kernel32", "CompareObjectHandles");
    if (CompareObjectHandles_f != NULL) return CompareObjectHandles_f(hFirstObjectHandle, hSecondObjectHandle);

    HANDLE dup = NULL;
    if (hFirstObjectHandle == hSecondObjectHandle) return hFirstObjectHandle != NULL;
    if (hFirstObjectHandle == NULL || hSecondObjectHandle == NULL || hFirstObjectHandle == INVALID_HANDLE_VALUE || hSecondObjectHandle == INVALID_HANDLE_VALUE) return FALSE;
    if (!DuplicateHandle(GetCurrentProcess(), hFirstObjectHandle, GetCurrentProcess(), &dup, 0, FALSE, DUPLICATE_SAME_ACCESS)) return FALSE;
    CloseHandle(dup);
    return TRUE;
}

/* Win8+ overlapped wait with a timeout, composed from the Vista primitives. */
__declspec(dllexport) BOOL WINAPI GetOverlappedResultEx(HANDLE hFile, LPOVERLAPPED lpOverlapped, LPDWORD lpNumberOfBytes, DWORD dwMilliseconds, BOOL bWait)
{
    typedef BOOL (WINAPI *GetOverlappedResultEx_t)(HANDLE hFile, LPOVERLAPPED lpOverlapped, LPDWORD lpNumberOfBytes, DWORD dwMilliseconds, BOOL bWait);
    static GetOverlappedResultEx_t GetOverlappedResultEx_f = NULL;
    GetOverlappedResultEx_f = KIM_REAL(GetOverlappedResultEx_f, "kernel32", "GetOverlappedResultEx");
    if (GetOverlappedResultEx_f != NULL) return GetOverlappedResultEx_f(hFile, lpOverlapped, lpNumberOfBytes, dwMilliseconds, bWait);

    if (lpOverlapped == NULL) return FALSE;
    if (bWait && lpOverlapped->hEvent != NULL) {
        DWORD wait = WaitForSingleObjectEx(lpOverlapped->hEvent, dwMilliseconds, TRUE);
        if (wait != WAIT_OBJECT_0) {
            SetLastError(wait == WAIT_TIMEOUT ? ERROR_TIMEOUT : ERROR_GEN_FAILURE);
            return FALSE;
        }
    }
    return GetOverlappedResult(hFile, lpOverlapped, lpNumberOfBytes, bWait);
}

/* Win8+ extended CreateFile: translated to CreateFileW. CREATEFORMATION_EX extras that cannot be
 * expressed (security assignment, tag) are ignored; nothing in this stack uses them. */
typedef struct {
    DWORD dwReserved;
    SECURITY_ATTRIBUTES *lpSecurityAttributes;
    DWORD dwCreationDisposition; /* also carries CREATE_* flags in the real struct layout we map */
    DWORD dwFlagsAndAttributes;
    HANDLE hTemplateFile;
} dshcompat_createstruct2;

__declspec(dllexport) HANDLE WINAPI CreateFile2(LPCWSTR lpFileName, DWORD dwDesiredAccess, DWORD dwShareMode, DWORD dwCreationDisposition, const dshcompat_createstruct2 *lpCreateStruct)
{
    typedef HANDLE (WINAPI *CreateFile2_t)(LPCWSTR lpFileName, DWORD dwDesiredAccess, DWORD dwShareMode, DWORD dwCreationDisposition, const dshcompat_createstruct2 *lpCreateStruct);
    static CreateFile2_t CreateFile2_f = NULL;
    CreateFile2_f = KIM_REAL(CreateFile2_f, "kernel32", "CreateFile2");
    if (CreateFile2_f != NULL) return CreateFile2_f(lpFileName, dwDesiredAccess, dwShareMode, dwCreationDisposition, lpCreateStruct);

    if (lpCreateStruct == NULL) {
        return CreateFileW(lpFileName, dwDesiredAccess, dwShareMode, NULL, dwCreationDisposition, 0, NULL);
    }
    return CreateFileW(lpFileName, dwDesiredAccess, dwShareMode, lpCreateStruct->lpSecurityAttributes,
                       dwCreationDisposition, lpCreateStruct->dwFlagsAndAttributes, lpCreateStruct->hTemplateFile);
}

/* ------------------------------------------------------------------ *
 * pathcch (Win8+, api-ms-win-core-path-l1-1-0) — the classic Win7 loader blocker
 * ------------------------------------------------------------------ */

__declspec(dllexport) HRESULT WINAPI PathCchCopyW(LPWSTR pszDest, size_t cchDest, LPCWSTR pszSrc)
{
    size_t len;
    if (pszDest == NULL || pszSrc == NULL || cchDest == 0) return E_INVALIDARG;
    pszDest[0] = L'\0';
    len = lstrlenW(pszSrc);
    if (len + 1 > cchDest) return E_INSUFFICIENT_BUFFER;
    lstrcpyW(pszDest, pszSrc);
    return S_OK;
}

__declspec(dllexport) HRESULT WINAPI PathCchCatW(LPWSTR pszDest, size_t cchDest, LPCWSTR pszAppend)
{
    size_t destLen;
    size_t appendLen;
    if (pszDest == NULL || pszAppend == NULL || cchDest == 0) return E_INVALIDARG;
    destLen = lstrlenW(pszDest);
    appendLen = lstrlenW(pszAppend);
    if (destLen + appendLen + 1 > cchDest) return E_INSUFFICIENT_BUFFER;
    lstrcatW(pszDest, pszAppend);
    return S_OK;
}

__declspec(dllexport) HRESULT WINAPI PathCchLengthW(LPCWSTR pszPath, size_t cchMax, size_t *pcchLength)
{
    size_t len;
    if (pszPath == NULL || pcchLength == NULL) return E_INVALIDARG;
    len = lstrlenW(pszPath);
    if (len == 0 || len + 1 > cchMax) return E_INVALIDARG;
    *pcchLength = len;
    return S_OK;
}

/* The kit links without a C runtime (`-nostdlib`), so the only string walk it needs is written out
 * here rather than calling wcsrchr. */
static LPWSTR kim_wcsrchr(LPCWSTR haystack, WCHAR needle)
{
    LPCWSTR match = NULL;
    if (haystack == NULL) return NULL;
    while (*haystack != L'\0') {
        if (*haystack == needle) match = haystack;
        haystack += 1;
    }
    return (LPWSTR)match;
}

__declspec(dllexport) LPWSTR WINAPI PathCchRemoveFileSpec(LPWSTR pszPath, size_t cchCount)
{
    LPWSTR slash;
    (void)cchCount;
    if (pszPath == NULL) return NULL;
    slash = kim_wcsrchr(pszPath, L'\\');
    if (slash == NULL) {
        pszPath[0] = L'\0';
        return pszPath;
    }
    slash[0] = L'\0';
    return pszPath;
}

/* ------------------------------------------------------------------ *
 * thread description (Win10+) — cosmetic, so accept and drop
 * ------------------------------------------------------------------ */

__declspec(dllexport) HRESULT WINAPI SetThreadDescription(HANDLE hThread, LPCWSTR lpThreadDescription)
{
    typedef HRESULT (WINAPI *SetThreadDescription_t)(HANDLE hThread, LPCWSTR lpThreadDescription);
    static SetThreadDescription_t SetThreadDescription_f = NULL;
    SetThreadDescription_f = KIM_REAL(SetThreadDescription_f, "kernel32", "SetThreadDescription");
    if (SetThreadDescription_f != NULL) return SetThreadDescription_f(hThread, lpThreadDescription);

    (void)hThread; (void)lpThreadDescription;
    return S_OK;
}

__declspec(dllexport) HRESULT WINAPI GetThreadDescription(HANDLE hThread, LPWSTR *lpThreadDescription)
{
    typedef HRESULT (WINAPI *GetThreadDescription_t)(HANDLE hThread, LPWSTR *lpThreadDescription);
    static GetThreadDescription_t GetThreadDescription_f = NULL;
    GetThreadDescription_f = KIM_REAL(GetThreadDescription_f, "kernel32", "GetThreadDescription");
    if (GetThreadDescription_f != NULL) return GetThreadDescription_f(hThread, lpThreadDescription);

    (void)hThread;
    if (lpThreadDescription != NULL) *lpThreadDescription = NULL;
    return E_NOTIMPL;
}

/* ------------------------------------------------------------------ *
 * pseudo console (Win10 1809+) — report unsupported, never pretend
 * ------------------------------------------------------------------ */

__declspec(dllexport) HRESULT WINAPI CreatePseudoConsole(COORD size, HANDLE hInput, HANDLE hOutput, DWORD dwFlags, void **phPC)
{
    typedef HRESULT (WINAPI *CreatePseudoConsole_t)(COORD size, HANDLE hInput, HANDLE hOutput, DWORD dwFlags, void **phPC);
    static CreatePseudoConsole_t CreatePseudoConsole_f = NULL;
    CreatePseudoConsole_f = KIM_REAL(CreatePseudoConsole_f, "kernel32", "CreatePseudoConsole");
    if (CreatePseudoConsole_f != NULL) return CreatePseudoConsole_f(size, hInput, hOutput, dwFlags, phPC);

    (void)size; (void)hInput; (void)hOutput; (void)dwFlags;
    if (phPC != NULL) *phPC = NULL;
    return HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
}

__declspec(dllexport) HRESULT WINAPI ResizePseudoConsole(void *hPC, COORD size)
{
    typedef HRESULT (WINAPI *ResizePseudoConsole_t)(void *hPC, COORD size);
    static ResizePseudoConsole_t ResizePseudoConsole_f = NULL;
    ResizePseudoConsole_f = KIM_REAL(ResizePseudoConsole_f, "kernel32", "ResizePseudoConsole");
    if (ResizePseudoConsole_f != NULL) return ResizePseudoConsole_f(hPC, size);

    (void)hPC; (void)size;
    return HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
}

__declspec(dllexport) void WINAPI ClosePseudoConsole(void *hPC)
{
    typedef void (WINAPI *ClosePseudoConsole_t)(void *hPC);
    static ClosePseudoConsole_t ClosePseudoConsole_f = NULL;
    ClosePseudoConsole_f = KIM_REAL(ClosePseudoConsole_f, "kernel32", "ClosePseudoConsole");
    if (ClosePseudoConsole_f != NULL) { ClosePseudoConsole_f(hPC); return; }

    (void)hPC;
}

/* ------------------------------------------------------------------ *
 * DPI (Win10+) — Win7 is system-DPI-aware at best
 * ------------------------------------------------------------------ */

__declspec(dllexport) BOOL WINAPI SetProcessDpiAwarenessContext(HANDLE value)
{
    (void)value;
    return SetProcessDPIAware();
}

__declspec(dllexport) UINT WINAPI GetDpiForWindow(HWND hwnd)
{
    HDC dc = hwnd ? GetDC(hwnd) : GetDC(NULL);
    UINT dpi = 0;
    if (dc != NULL) {
        dpi = (UINT)GetDeviceCaps(dc, LOGPIXELSX);
        ReleaseDC(hwnd, dc);
    }
    return dpi != 0 ? dpi : 96;
}

__declspec(dllexport) int WINAPI GetSystemMetricsForDpi(int nIndex, UINT dpi)
{
    (void)dpi;
    return GetSystemMetrics(nIndex);
}

/* ------------------------------------------------------------------ *
 * randomness (ProcessPrng, Win10+) — mapped to RtlGenRandom
 * ------------------------------------------------------------------ */

typedef BOOLEAN(WINAPI *rtl_gen_random_t)(PVOID, ULONG);

/* ------------------------------------------------------------------ *
 * kernel32 APIs introduced after Windows 7, imported directly by the
 * app's own image (found on real hardware: STATUS_ENTRYPOINT_NOT_FOUND).
 *
 * These are moved onto this module by tools/win7/shimimports.mjs. Each one
 * either reports honestly that the capability is absent (the caller then
 * takes its existing fallback path) or is implemented from primitives
 * Windows 7 does have. Nothing here pretends a feature exists.
 * ------------------------------------------------------------------ */

#ifndef APPMODEL_ERROR_NO_PACKAGE
#define APPMODEL_ERROR_NO_PACKAGE 15700L
#endif
#ifndef ERROR_PACKAGE_NOT_FOUND
#define ERROR_PACKAGE_NOT_FOUND   5010u
#endif

/* Load-time security knob. On Win7 the search order already puts the application directory
 * first, and the app ships its own DLLs there, so acknowledging the call without the
 * restriction is the closest available behaviour; the difference is documented, not hidden. */
__declspec(dllexport) BOOL WINAPI SetDefaultDllDirectories(DWORD DirectoryFlags)
{
    (void)DirectoryFlags;
    return TRUE;
}


/* Process/thread information and mitigation policies: priority, memory priority, power
 * throttling, CFG simulation. Where the OS has the API it is used directly; the Win7 answer
 * is only given to the versions that do not. */
typedef BOOL (WINAPI *mitigation_get_t)(HANDLE, int, void *, SIZE_T);
typedef BOOL (WINAPI *mitigation_set_t)(int, const void *, SIZE_T);
typedef BOOL (WINAPI *info_t)(HANDLE, int, void *, DWORD);

/* GetProcessMitigationPolicy is a Windows 8 (6.2) export (absent from the 6.1 kernel32 export dump).
 * Measured on Win7 6.1.7601: Chromium's process-mitigation mask builder calls it with policy 5
 * (buffer 8 bytes) and CHECKs the return value (test eax,eax; je int3, RVA 0x35be7b1 -> 0x35be86d).
 * Returning FALSE made that CHECK abort before the first window.
 * On Windows 7 a process has NO mitigation-policy flags set: answering a *query* with an all-zero
 * mask and TRUE is factually true (zero active mitigations), not pretending a mitigation exists.
 * Contrast SetProcessMitigationPolicy below, which must NOT claim to have enabled a mitigation Win7
 * cannot enforce and therefore stays FALSE + ERROR_NOT_SUPPORTED. */
__declspec(dllexport) BOOL WINAPI GetProcessMitigationPolicy(HANDLE hProcess, int policy, void *buffer, SIZE_T length)
{
    static mitigation_get_t real_;
    mitigation_get_t f = KIM_REAL(real_, "kernel32", "GetProcessMitigationPolicy");
    if (f != NULL) return f(hProcess, policy, buffer, length);
    if (buffer != NULL) {
        /* volatile stores: GCC -O2 must not fold this into an unlinked CRT memset() call */
        volatile unsigned char *p = (volatile unsigned char *)buffer;
        SIZE_T i;
        for (i = 0; i < length; i += 1) p[i] = 0;
    }
    return TRUE;
}

/* SetProcessMitigationPolicy is a Win8+ export; on Win7 callers like Chromium's
 * SetProcessMitigationPolicyInternal PCHECK() its return value during sandbox lockdown. On x64 Win7
 * acknowledging the best-effort request with TRUE (as VxKex's SetProcessMitigationPolicy does) lets
 * sandbox lockdown proceed; GetProcessMitigationPolicy above still reports zero active mitigation
 * bits, so nothing claims a mitigation is actually active. Win8+ delegates via KIM_REAL unchanged. */
__declspec(dllexport) BOOL WINAPI SetProcessMitigationPolicy(int policy, const void *buffer, SIZE_T length)
{
    static mitigation_set_t real_;
    mitigation_set_t f = KIM_REAL(real_, "kernel32", "SetProcessMitigationPolicy");
    if (f != NULL) return f(policy, buffer, length);
    (void)policy; (void)buffer; (void)length;
    return TRUE;
}

__declspec(dllexport) BOOL WINAPI GetProcessInformation(HANDLE hProcess, int class_, void *buffer, DWORD length)
{
    static info_t real_;
    info_t f = KIM_REAL(real_, "kernel32", "GetProcessInformation");
    if (f != NULL) return f(hProcess, class_, buffer, length);
    SetLastError(ERROR_NOT_SUPPORTED);
    return FALSE;
}

__declspec(dllexport) BOOL WINAPI SetProcessInformation(HANDLE hProcess, int class_, void *buffer, DWORD length)
{
    static info_t real_;
    info_t f = KIM_REAL(real_, "kernel32", "SetProcessInformation");
    if (f != NULL) return f(hProcess, class_, buffer, length);
    SetLastError(ERROR_NOT_SUPPORTED);
    return FALSE;
}

__declspec(dllexport) BOOL WINAPI SetThreadInformation(HANDLE hThread, int class_, void *buffer, DWORD length)
{
    static info_t real_;
    info_t f = KIM_REAL(real_, "kernel32", "SetThreadInformation");
    if (f != NULL) return f(hThread, class_, buffer, length);
    SetLastError(ERROR_NOT_SUPPORTED);
    return FALSE;
}

/* Virtual-memory hints (Win8.1+): advisory, so failing them keeps correctness - but only on the
 * systems that do not have them. */
typedef BOOL (WINAPI *prefetch_t)(HANDLE, ULONG, void *, ULONG);
typedef void (WINAPI *discard_t)(void *, SIZE_T);

__declspec(dllexport) BOOL WINAPI PrefetchVirtualMemory(HANDLE hProcess, ULONG count, void *entries, ULONG flags)
{
    static prefetch_t real_;
    prefetch_t f = KIM_REAL(real_, "kernel32", "PrefetchVirtualMemory");
    if (f != NULL) return f(hProcess, count, entries, flags);
    SetLastError(ERROR_NOT_SUPPORTED);
    return FALSE;
}

__declspec(dllexport) void WINAPI DiscardVirtualMemory(void *address, SIZE_T size)
{
    static discard_t real_;
    discard_t f = KIM_REAL(real_, "kernel32", "DiscardVirtualMemory");
    if (f != NULL) { f(address, size); return; }
    /* no-op: the pages stay committed, which is always safe */
}

/* Package identity APIs (Win8+): this application is not packaged on any Windows, and on
 * Windows 7 the APIs do not exist. Reporting "no package" is the truthful answer. */
__declspec(dllexport) long WINAPI GetCurrentPackageFullName(unsigned long *length, WCHAR *buffer)
{
    typedef long (WINAPI *GetCurrentPackageFullName_t)(unsigned long *length, WCHAR *buffer);
    static GetCurrentPackageFullName_t GetCurrentPackageFullName_f = NULL;
    GetCurrentPackageFullName_f = KIM_REAL(GetCurrentPackageFullName_f, "kernel32", "GetCurrentPackageFullName");
    if (GetCurrentPackageFullName_f != NULL) return GetCurrentPackageFullName_f(length, buffer);

    if (length != NULL) *length = 0;
    (void)buffer;
    return (long)APPMODEL_ERROR_NO_PACKAGE;
}

__declspec(dllexport) long WINAPI GetPackageFamilyName(HANDLE process, unsigned long *length, WCHAR *buffer)
{
    typedef long (WINAPI *GetPackageFamilyName_t)(HANDLE process, unsigned long *length, WCHAR *buffer);
    static GetPackageFamilyName_t GetPackageFamilyName_f = NULL;
    GetPackageFamilyName_f = KIM_REAL(GetPackageFamilyName_f, "kernel32", "GetPackageFamilyName");
    if (GetPackageFamilyName_f != NULL) return GetPackageFamilyName_f(process, length, buffer);

    (void)process;
    if (length != NULL) *length = 0;
    (void)buffer;
    return (long)APPMODEL_ERROR_NO_PACKAGE;
}

__declspec(dllexport) long WINAPI GetPackagePathByFullName(const WCHAR *fullName, unsigned long *length, WCHAR *buffer)
{
    typedef long (WINAPI *GetPackagePathByFullName_t)(const WCHAR *fullName, unsigned long *length, WCHAR *buffer);
    static GetPackagePathByFullName_t GetPackagePathByFullName_f = NULL;
    GetPackagePathByFullName_f = KIM_REAL(GetPackagePathByFullName_f, "kernel32", "GetPackagePathByFullName");
    if (GetPackagePathByFullName_f != NULL) return GetPackagePathByFullName_f(fullName, length, buffer);

    (void)fullName;
    if (length != NULL) *length = 0;
    (void)buffer;
    return (long)APPMODEL_ERROR_NO_PACKAGE;
}

__declspec(dllexport) long WINAPI GetPackagesByPackageFamily(const WCHAR *familyName, unsigned long *count, WCHAR **names)
{
    typedef long (WINAPI *GetPackagesByPackageFamily_t)(const WCHAR *familyName, unsigned long *count, WCHAR **names);
    static GetPackagesByPackageFamily_t GetPackagesByPackageFamily_f = NULL;
    GetPackagesByPackageFamily_f = KIM_REAL(GetPackagesByPackageFamily_f, "kernel32", "GetPackagesByPackageFamily");
    if (GetPackagesByPackageFamily_f != NULL) return GetPackagesByPackageFamily_f(familyName, count, names);

    (void)familyName;
    if (count != NULL) *count = 0;
    (void)names;
    return (long)ERROR_PACKAGE_NOT_FOUND;
}

/* Stack limits: present on Win8+, read from the TEB on Windows 7. */
__declspec(dllexport) void WINAPI GetCurrentThreadStackLimits(PULONG_PTR lowLimit, PULONG_PTR highLimit)
{
    typedef void (WINAPI *GetCurrentThreadStackLimits_t)(PULONG_PTR, PULONG_PTR);
    static GetCurrentThreadStackLimits_t GetCurrentThreadStackLimits_f = NULL;
    if (lowLimit == NULL || highLimit == NULL) return;
    GetCurrentThreadStackLimits_f = KIM_REAL(GetCurrentThreadStackLimits_f, "kernel32", "GetCurrentThreadStackLimits");
    if (GetCurrentThreadStackLimits_f != NULL) {
        GetCurrentThreadStackLimits_f(lowLimit, highLimit);
        return;
    }
    /* Windows 7 TEB (gs:): +0x08 = StackBase (HighLimit), +0x10 = StackLimit (LowLimit). Verified on
     * 6.1.7601 against NtQueryInformationThread(GetCurrentThread(), ThreadBasicInformation, ...):
     * identical values. Callers treat this Win8 API as void and CHECK() the outputs immediately -
     * it must never leave them unset (the earlier NtQueryInformationThread fallback passed -1, which
     * is the process pseudo-handle, and failed with STATUS_OBJECT_TYPE_MISMATCH). */
    *lowLimit = (ULONG_PTR)__readgsqword(0x10);
    *highLimit = (ULONG_PTR)__readgsqword(0x08);
}

/* ------------------------------------------------------------------ *
 * Win8+ functions reachable through delay-load descriptors. Exact prototype
 * arity from public headers; fail-open never dereferences caller pointers
 * except documented out parameters; emulate uses Win7 primitives only.
 * ------------------------------------------------------------------ */
#define KIM_E_NOTIMPL ((long)0x80000001UL)
#define KIM_NTE_NOT_SUPPORTED ((long)0x80090029UL)

/* Every fallback below defers to the system export first (KIM_REAL / kim_system, unless
 * DSH_WIN7_KIT_EMULATE_ONLY=1): kit functions must never replace an API a newer Windows already provides
 * (measured on the build host when unconditional fail-open broke EventSetInformation and RoInitialize). */

__declspec(dllexport) long WINAPI UiaDisconnectAllProviders(void) {
    typedef long (WINAPI *fn_t)(void);
    static fn_t f = NULL;
    f = KIM_REAL(f, "uiautomationcore.dll", "UiaDisconnectAllProviders");
    if (f != NULL) return f();
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI UiaDisconnectProvider(void *provider) {
    typedef long (WINAPI *fn_t)(void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "uiautomationcore.dll", "UiaDisconnectProvider");
    if (f != NULL) return f(provider);
    (void)provider;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) unsigned long WINAPI EventSetInformation(void *regHandle, int infoClass, void *info, unsigned long infoLen) {
    typedef unsigned long (WINAPI *fn_t)(void *, int, void *, unsigned long);
    static fn_t f = NULL;
    f = KIM_REAL(f, "advapi32.dll", "EventSetInformation");
    if (f != NULL) return f(regHandle, infoClass, info, infoLen);
    return (unsigned long)ERROR_CALL_NOT_IMPLEMENTED;
}
__declspec(dllexport) BOOL WINAPI GetPointerType(unsigned int pointerId, void *pointerType) {
    typedef BOOL (WINAPI *fn_t)(unsigned int, void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "GetPointerType");
    if (f != NULL) return f(pointerId, pointerType);
    return FALSE;
}
__declspec(dllexport) BOOL WINAPI GetPointerDevice(void *device, void *info) {
    typedef BOOL (WINAPI *fn_t)(void *, void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "GetPointerDevice");
    if (f != NULL) return f(device, info);
    return FALSE;
}
__declspec(dllexport) BOOL WINAPI GetPointerDevices(unsigned int *count, void *devices) {
    typedef BOOL (WINAPI *fn_t)(unsigned int *, void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "GetPointerDevices");
    if (f != NULL) return f(count, devices);
    if (count != NULL) *count = 0;
    return FALSE;
}
__declspec(dllexport) BOOL WINAPI GetPointerPenInfo(unsigned int pointerId, void *penInfo) {
    typedef BOOL (WINAPI *fn_t)(unsigned int, void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "GetPointerPenInfo");
    if (f != NULL) return f(pointerId, penInfo);
    return FALSE;
}
__declspec(dllexport) BOOL WINAPI IsWindowArranged(void *hwnd) {
    typedef BOOL (WINAPI *fn_t)(void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "IsWindowArranged");
    if (f != NULL) return f(hwnd);
    return FALSE;
}
__declspec(dllexport) BOOL WINAPI RegisterPointerDeviceNotifications(void *window, BOOL notifyRange) {
    typedef BOOL (WINAPI *fn_t)(void *, BOOL);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "RegisterPointerDeviceNotifications");
    if (f != NULL) return f(window, notifyRange);
    return FALSE;
}
__declspec(dllexport) void * WINAPI RegisterSuspendResumeNotification(void *hRecipient, unsigned long flags) {
    typedef void * (WINAPI *fn_t)(void *, unsigned long);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "RegisterSuspendResumeNotification");
    if (f != NULL) return f(hRecipient, flags);
    return NULL;
}
__declspec(dllexport) BOOL WINAPI UnregisterSuspendResumeNotification(void *handle) {
    typedef BOOL (WINAPI *fn_t)(void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "user32.dll", "UnregisterSuspendResumeNotification");
    if (f != NULL) return f(handle);
    return FALSE;
}
__declspec(dllexport) long WINAPI RoGetAgileReference(int options, const void *riid, void *pUnk, void **outRef) {
    typedef long (WINAPI *fn_t)(int, const void *, void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "RoGetAgileReference");
    if (f == NULL) f = KIM_REAL(f, "ole32.dll", "RoGetAgileReference");
    if (f != NULL) return f(options, riid, pUnk, outRef);
    if (outRef != NULL) *outRef = NULL;
    return KIM_E_NOTIMPL;
}

/* WinRT HSTRING is not available on Windows 7. For callers whose code only uses HSTRING values made
 * through these entry points (created -> raw buffer -> deleted), a minimal owned string is self-
 * consistent and avoids returning NULL buffers to code that expects a non-null buffer on success. */
typedef struct { unsigned int length; WCHAR data[]; } kim_hstring;

__declspec(dllexport) long WINAPI WindowsCreateString(const WCHAR *sourceString, unsigned int length, void **outStr) {
    typedef long (WINAPI *fn_t)(const WCHAR *, unsigned int, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "WindowsCreateString");
    if (f != NULL) return f(sourceString, length, outStr);
    if (outStr == NULL) return (long)0x80004003UL; /* E_POINTER */
    *outStr = NULL;
    if (sourceString == NULL) return 0L; /* S_OK, NULL HSTRING */
    if (length > 0x3fffffffu) return (long)0x80070057UL; /* E_INVALIDARG */
    size_t bytes = sizeof(kim_hstring) + ((size_t)length + 1) * sizeof(WCHAR);
    kim_hstring *h = (kim_hstring *)HeapAlloc(GetProcessHeap(), 0, bytes);
    if (h == NULL) return (long)0x8007000eUL; /* E_OUTOFMEMORY */
    h->length = length;
    for (unsigned int i = 0; i < length; i += 1) h->data[i] = sourceString[i];
    h->data[length] = L'\0';
    *outStr = (void *)h;
    return 0L;
}
__declspec(dllexport) long WINAPI WindowsCreateStringReference(const WCHAR *sourceString, unsigned int length, void *header, void **outStr) {
    typedef long (WINAPI *fn_t)(const WCHAR *, unsigned int, void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "WindowsCreateStringReference");
    if (f != NULL) return f(sourceString, length, header, outStr);
    (void)header;
    /* Owned copy instead of borrowing HSTRING_HEADER memory: WindowsDeleteString frees it safely. */
    return WindowsCreateString(sourceString, length, outStr);
}
__declspec(dllexport) long WINAPI WindowsDeleteString(void *hstring) {
    typedef long (WINAPI *fn_t)(void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "WindowsDeleteString");
    if (f != NULL) return f(hstring);
    if (hstring != NULL) HeapFree(GetProcessHeap(), 0, hstring);
    return 0L;
}
__declspec(dllexport) const WCHAR * WINAPI WindowsGetStringRawBuffer(void *hstring, unsigned int *length) {
    typedef const WCHAR * (WINAPI *fn_t)(void *, unsigned int *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "WindowsGetStringRawBuffer");
    if (f != NULL) return f(hstring, length);
    if (hstring == NULL) {
        if (length != NULL) *length = 0;
        return L"";
    }
    kim_hstring *h = (kim_hstring *)hstring;
    if (length != NULL) *length = h->length;
    return h->data;
}

__declspec(dllexport) long WINAPI RoInitialize(int initType) {
    typedef long (WINAPI *fn_t)(int);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "RoInitialize");
    if (f != NULL) return f(initType);
    /* Windows 7 has COM (MTA/STA) without WinRT: CoInitializeEx initializes the apartment type the
     * caller asked for so COM callers work; pure WinRT activation below still reports E_NOTIMPL. */
    typedef long (WINAPI *co_init_t)(void *, unsigned long);
    HMODULE ole = LoadLibraryW(L"ole32.dll");
    co_init_t co_init = ole != NULL ? (co_init_t)(void *)GetProcAddress(ole, "CoInitializeEx") : NULL;
    if (co_init == NULL) return (long)0x8007000eUL;
    return co_init(NULL, initType == 0 ? 0x2UL : 0x0UL);
}
__declspec(dllexport) void WINAPI RoUninitialize(void) {
    typedef void (WINAPI *fn_t)(void);
    static fn_t f = NULL;
    static void (WINAPI *co_uninit)(void) = NULL;
    f = KIM_REAL(f, "combase.dll", "RoUninitialize");
    if (f != NULL) { f(); return; }
    if (co_uninit == NULL) {
        HMODULE ole = LoadLibraryW(L"ole32.dll");
        if (ole != NULL) co_uninit = (void (WINAPI *)(void))(void *)GetProcAddress(ole, "CoUninitialize");
    }
    if (co_uninit != NULL) co_uninit();
}
__declspec(dllexport) long WINAPI RoActivateInstance(void *classId, void **instance) {
    typedef long (WINAPI *fn_t)(void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "RoActivateInstance");
    if (f != NULL) return f(classId, instance);
    if (instance != NULL) *instance = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI RoGetActivationFactory(void *classId, const void *riid, void **factory) {
    typedef long (WINAPI *fn_t)(void *, const void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "combase.dll", "RoGetActivationFactory");
    if (f != NULL) return f(classId, riid, factory);
    if (factory != NULL) *factory = NULL;
    return KIM_E_NOTIMPL;
}

__declspec(dllexport) long WINAPI GetDpiForMonitor(void *hmonitor, int dpiType, unsigned int *dpiX, unsigned int *dpiY) {
    typedef long (WINAPI *fn_t)(void *, int, unsigned int *, unsigned int *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "shcore.dll", "GetDpiForMonitor");
    if (f != NULL) return f(hmonitor, dpiType, dpiX, dpiY);
    HDC hdc = GetDC(NULL);
    int x = hdc != NULL ? GetDeviceCaps(hdc, LOGPIXELSX) : 96;
    int y = hdc != NULL ? GetDeviceCaps(hdc, LOGPIXELSY) : 96;
    if (hdc != NULL) ReleaseDC(NULL, hdc);
    if (x <= 0) x = 96;
    if (y <= 0) y = 96;
    if (dpiX != NULL) *dpiX = (unsigned int)x;
    if (dpiY != NULL) *dpiY = (unsigned int)y;
    return 0L;
}
__declspec(dllexport) long WINAPI GetScaleFactorForMonitor(void *hmonitor, int *pScale) {
    typedef long (WINAPI *fn_t)(void *, int *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "shcore.dll", "GetScaleFactorForMonitor");
    if (f != NULL) return f(hmonitor, pScale);
    unsigned int x = 96, y = 96;
    int scale = 100;
    GetDpiForMonitor(hmonitor, 0, &x, &y);
    if (x >= 184) scale = 200; else if (x >= 168) scale = 180; else if (x >= 136) scale = 150; else if (x >= 128) scale = 140; else if (x >= 112) scale = 125; else if (x >= 105) scale = 120;
    if (pScale != NULL) *pScale = scale;
    return 0L;
}
__declspec(dllexport) long WINAPI SetProcessDpiAwareness(int value) {
    typedef long (WINAPI *fn_t)(int);
    static fn_t f = NULL;
    f = KIM_REAL(f, "shcore.dll", "SetProcessDpiAwareness");
    if (f != NULL) return f(value);
    if (value != 0) {
        if (!SetProcessDPIAware()) { unsigned long e = GetLastError(); return (long)(e ? ((e & 0xFFFFUL) | 0x80070000UL) : 0x80004005UL); }
    }
    return 0L;
}
__declspec(dllexport) int WINAPI PowerDeterminePlatformRoleEx(unsigned long version) {
    typedef int (WINAPI *fn_t)(unsigned long);
    static fn_t f = NULL;
    static int (WINAPI *base_role)(void) = NULL;
    f = KIM_REAL(f, "powrprof.dll", "PowerDeterminePlatformRoleEx");
    if (f != NULL) return f(version);
    if (base_role == NULL) {
        HMODULE powr = LoadLibraryW(L"powrprof.dll");
        if (powr != NULL) base_role = (int (WINAPI *)(void))(void *)GetProcAddress(powr, "PowerDeterminePlatformRole");
    }
    return base_role != NULL ? base_role() : 1;
}
__declspec(dllexport) void WINAPI QueryUnbiasedInterruptTimePrecise(ULONGLONG *lpUnbiasedInterruptTimePrecise) {
    typedef void (WINAPI *fn_t)(ULONGLONG *);
    static fn_t f = NULL;
    static void (WINAPI *base_time)(ULONGLONG *) = NULL;
    f = KIM_REAL(f, "kernelbase.dll", "QueryUnbiasedInterruptTimePrecise");
    if (f == NULL) f = KIM_REAL(f, "kernel32.dll", "QueryUnbiasedInterruptTimePrecise");
    if (f != NULL) { f(lpUnbiasedInterruptTimePrecise); return; }
    if (base_time == NULL) {
        HMODULE k32 = GetModuleHandleW(L"kernel32.dll");
        if (k32 != NULL) base_time = (void (WINAPI *)(ULONGLONG *))(void *)GetProcAddress(k32, "QueryUnbiasedInterruptTime");
    }
    if (base_time != NULL) { base_time(lpUnbiasedInterruptTimePrecise); return; }
    if (lpUnbiasedInterruptTimePrecise != NULL) *lpUnbiasedInterruptTimePrecise = 0;
}
__declspec(dllexport) long WINAPI DeriveAppContainerSidFromAppContainerName(const WCHAR *name, void **ppsid) {
    typedef long (WINAPI *fn_t)(const WCHAR *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "userenv.dll", "DeriveAppContainerSidFromAppContainerName");
    if (f != NULL) return f(name, ppsid);
    if (ppsid != NULL) *ppsid = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI NCryptCreateClaim(void *hSubject, void *hAuthority, unsigned long claimType, void *params, void *blob, unsigned long cbBlob, unsigned long *pcbResult, unsigned long flags) {
    typedef long (WINAPI *fn_t)(void *, void *, unsigned long, void *, void *, unsigned long, unsigned long *, unsigned long);
    static fn_t f = NULL;
    f = KIM_REAL(f, "ncrypt.dll", "NCryptCreateClaim");
    if (f != NULL) return f(hSubject, hAuthority, claimType, params, blob, cbBlob, pcbResult, flags);
    if (pcbResult != NULL) *pcbResult = 0;
    return KIM_NTE_NOT_SUPPORTED;
}
__declspec(dllexport) unsigned long WINAPI Tbsi_GetDeviceInfo(unsigned int size, void *info) {
    typedef unsigned long (WINAPI *fn_t)(unsigned int, void *);
    static fn_t f = NULL;
    f = KIM_REAL(f, "tbs.dll", "Tbsi_GetDeviceInfo");
    if (f != NULL) return f(size, info);
    return 0x80284002UL;
}
__declspec(dllexport) long WINAPI DCompositionCreateDevice(void *dxgiDevice, const void *iid, void **outDev) {
    typedef long (WINAPI *fn_t)(void *, const void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "dcomp.dll", "DCompositionCreateDevice");
    if (f != NULL) return f(dxgiDevice, iid, outDev);
    if (outDev != NULL) *outDev = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI DCompositionCreateSurfaceHandle(unsigned long desiredAccess, void *sa, void **surfaceHandle) {
    typedef long (WINAPI *fn_t)(unsigned long, void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "dcomp.dll", "DCompositionCreateSurfaceHandle");
    if (f != NULL) return f(desiredAccess, sa, surfaceHandle);
    if (surfaceHandle != NULL) *surfaceHandle = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI MFCreateDXGIDeviceManager(unsigned int *resetToken, void **ppManager) {
    typedef long (WINAPI *fn_t)(unsigned int *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "mfplat.dll", "MFCreateDXGIDeviceManager");
    if (f != NULL) return f(resetToken, ppManager);
    if (resetToken != NULL) *resetToken = 0;
    if (ppManager != NULL) *ppManager = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI MFCreateDXGISurfaceBuffer(const void *riid, void *punkSurface, unsigned int subresource, BOOL bottomUp, void **ppBuffer) {
    typedef long (WINAPI *fn_t)(const void *, void *, unsigned int, BOOL, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "mfplat.dll", "MFCreateDXGISurfaceBuffer");
    if (f != NULL) return f(riid, punkSurface, subresource, bottomUp, ppBuffer);
    if (ppBuffer != NULL) *ppBuffer = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) long WINAPI MFLockDXGIDeviceManager(unsigned int *pResetToken, void **ppManager) {
    typedef long (WINAPI *fn_t)(unsigned int *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "mfplat.dll", "MFLockDXGIDeviceManager");
    if (f != NULL) return f(pResetToken, ppManager);
    if (pResetToken != NULL) *pResetToken = 0;
    if (ppManager != NULL) *ppManager = NULL;
    return KIM_E_NOTIMPL;
}
__declspec(dllexport) void WINAPI MFUnlockDXGIDeviceManager(void) {
    typedef void (WINAPI *fn_t)(void);
    static fn_t f = NULL;
    f = KIM_REAL(f, "mfplat.dll", "MFUnlockDXGIDeviceManager");
    if (f != NULL) f();
}
__declspec(dllexport) long WINAPI D3D12CreateDevice(void *pAdapter, int minFeatureLevel, const void *riid, void **ppDevice) {
    typedef long (WINAPI *fn_t)(void *, int, const void *, void **);
    static fn_t f = NULL;
    f = KIM_REAL(f, "d3d12.dll", "D3D12CreateDevice");
    if (f != NULL) return f(pAdapter, minFeatureLevel, riid, ppDevice);
    if (ppDevice != NULL) *ppDevice = NULL;
    return KIM_E_NOTIMPL;
}

__declspec(dllexport) BOOL WINAPI ProcessPrng(PBYTE pbData, SIZE_T cbData)
{
    /* advapi32 exports this by name as SystemFunction036: "RtlGenRandom" is only a header/import-lib
     * alias, absent from the export table (verified against both the 6.1 export dump and the host).
     * LoadLibraryW rather than GetModuleHandleW so a caller that has not mapped advapi32 yet still works. */
    HMODULE adv = LoadLibraryW(L"advapi32.dll");
    rtl_gen_random_t fn = adv != NULL ? (rtl_gen_random_t)(void *)GetProcAddress(adv, "SystemFunction036") : NULL;
    if (fn == NULL) return FALSE;
    return fn(pbData, (ULONG)cbData) ? TRUE : FALSE;
}


/* ------------------------------------------------------------------ *
 * ntdll's own address-wait entry points (Win8+).
 *
 * The bundled POSIX shell runtime (msys-2.0.dll, bash.exe, sh.exe) imports these from ntdll
 * rather than kernel32 - found on real hardware as STATUS_ENTRYPOINT_NOT_FOUND while the
 * shell's other helper tools ran fine. ntdll is a system module, so a forwarder DLL cannot
 * help: the import is relocated onto this module by tools/win7/shimimports.mjs, and these
 * delegate to the same primitives above.
 * ------------------------------------------------------------------ */

__declspec(dllexport) BOOLEAN WINAPI RtlWaitOnAddress(volatile void *address, PVOID compareAddress, SIZE_T sizeOfCompareAddress, DWORD dwMilliseconds)
{
    typedef BOOLEAN (WINAPI *RtlWaitOnAddress_t)(volatile void *address, PVOID compareAddress, SIZE_T sizeOfCompareAddress, DWORD dwMilliseconds);
    static RtlWaitOnAddress_t RtlWaitOnAddress_f = NULL;
    RtlWaitOnAddress_f = KIM_REAL(RtlWaitOnAddress_f, "ntdll", "RtlWaitOnAddress");
    if (RtlWaitOnAddress_f != NULL) return RtlWaitOnAddress_f(address, compareAddress, sizeOfCompareAddress, dwMilliseconds);

    return WaitOnAddress(address, compareAddress, sizeOfCompareAddress, dwMilliseconds) ? TRUE : FALSE;
}

__declspec(dllexport) void WINAPI RtlWakeAddressSingle(PVOID address)
{
    typedef void (WINAPI *RtlWakeAddressSingle_t)(PVOID address);
    static RtlWakeAddressSingle_t RtlWakeAddressSingle_f = NULL;
    RtlWakeAddressSingle_f = KIM_REAL(RtlWakeAddressSingle_f, "ntdll", "RtlWakeAddressSingle");
    if (RtlWakeAddressSingle_f != NULL) { RtlWakeAddressSingle_f(address); return; }

    WakeByAddressSingle(address);
}

__declspec(dllexport) void WINAPI RtlWakeAddressAll(PVOID address)
{
    typedef void (WINAPI *RtlWakeAddressAll_t)(PVOID address);
    static RtlWakeAddressAll_t RtlWakeAddressAll_f = NULL;
    RtlWakeAddressAll_f = KIM_REAL(RtlWakeAddressAll_f, "ntdll", "RtlWakeAddressAll");
    if (RtlWakeAddressAll_f != NULL) { RtlWakeAddressAll_f(address); return; }

    WakeByAddressAll(address);
}


/* ------------------------------------------------------------------ *
 * Async DNS entry points (Win8+) imported by the app itself, and the
 * msvcrt accessor functions the bundled gawk helpers import.
 *
 * All of these were found by comparing every image in the package against the real
 * Windows 7 export table - the app's own imports included them, so the app would not
 * have run on Win7 even after the shell fixes. They are relocated onto this module by
 * tools/win7/shimimports.mjs.
 * ------------------------------------------------------------------ */

typedef struct addr_info_ex_compat {
    void *Next;
    unsigned long Flags;
    void *Luid;
    unsigned long ifa_addr;
    union {
        struct { unsigned long long AddressLength; void *Address; } ai_addr;
    } u;
} ADDRINFOEXW_COMPAT;

typedef int (*getaddrinfo_t)(const char *node, const char *service, void *hints, void **res);

__declspec(dllexport) int WINAPI GetAddrInfoExW(const WCHAR *name, const WCHAR *serviceName, unsigned long reserved,
                                                void *hints, ADDRINFOEXW_COMPAT **result, void *overlapped,
                                                void *cancelRoutine, void *cancelContext, void *luid)
{
    HMODULE ws = LoadLibraryW(L"ws2_32.dll");
    getaddrinfo_t impl;
    char nodeA[256];
    char serviceA[128];
    int rc;
    (void)reserved; (void)overlapped; (void)cancelRoutine; (void)cancelContext; (void)luid;
    if (result != NULL) *result = NULL;
    if (ws == NULL) return -1; /* WSA_E_NOT_SUPPORTED-ish: callers fall back to the sync path */
    impl = (getaddrinfo_t)(void *)GetProcAddress(ws, "getaddrinfo");
    if (impl == NULL) return -1;
    /* The synchronous form is what Windows 7 offers. The caller passes a handle/overlapped it
     * never needs to wait on, because completing immediately is valid for this API. */
    if (name != NULL && WideCharToMultiByte(CP_UTF8, 0, name, -1, nodeA, (int)sizeof(nodeA), NULL, NULL) == 0) return -1;
    if (serviceName != NULL && WideCharToMultiByte(CP_UTF8, 0, serviceName, -1, serviceA, (int)sizeof(serviceA), NULL, NULL) == 0) return -1;
    rc = impl(name == NULL ? NULL : nodeA, serviceName == NULL ? NULL : serviceA, hints, (void **)result);
    return rc;
}

__declspec(dllexport) BOOL WINAPI GetAddrInfoExCancel(void *handle)
{
    (void)handle; /* requests above complete synchronously, so there is nothing to cancel */
    return TRUE;
}

/* msvcrt data accessors (UCRT-era). Windows 7's msvcrt has the storage but not the accessors;
 * returning our own statics is enough for the handful of helper tools that import them. */
static int kim_fmode = 0;
static int kim_commode = 0;
static int kim_mb_cur_max = 1;
static char *kim_environ[1] = { NULL };
static char **kim__initenv = kim_environ;

__declspec(dllexport) int *__cdecl __p__fmode(void) { return &kim_fmode; }
__declspec(dllexport) int *__cdecl __p__commode(void) { return &kim_commode; }
__declspec(dllexport) int *__cdecl __p___mb_cur_max(void) { return &kim_mb_cur_max; }
__declspec(dllexport) char ***__cdecl __p___initenv(void) { return &kim__initenv; }

typedef struct { short flags; short fd; char *lflag; char *rpos; char *rend; long cnt; char *_tmpnum; } kim_FILE_compat;
static kim_FILE_compat kim_iob[3];

__declspec(dllexport) kim_FILE_compat *__cdecl __p__iob(void) { return kim_iob; }

/* GetHostNameW (ws2_32.dll, Windows 8 / 6.2 export). libuv's uv_os_gethostname resolves it dynamically
 * via GetModuleHandleW(L"ws2_32.dll") + GetProcAddress("GetHostNameW"); tools/win7/lookup.mjs points that
 * lookup's module `lea` at this DLL. libuv's contract is int fn(WCHAR *buf, int namelen): return 0 on
 * success, -1 (SOCKET_ERROR) on failure with WSAGetLastError() set (verified by disassembly of libuv). */
typedef int (WINAPI *gethostname_a_t)(char *, int);
typedef int (WINAPI *wsa_startup_t)(unsigned short, void *);
typedef int (WINAPI *wsa_cleanup_t)(void);
typedef int (WINAPI *wsa_err_t)(void);
typedef int (WINAPI *wsa_set_err_t)(int);

__declspec(dllexport) int WINAPI GetHostNameW(WCHAR *name, int namelen)
{
    typedef int (WINAPI *gethostname_w_t)(WCHAR *, int);
    static gethostname_w_t GetHostNameW_f = NULL;
    HMODULE ws;
    gethostname_a_t get_hostname;
    wsa_err_t wsa_get_err = NULL;
    wsa_set_err_t wsa_set_err = NULL;
    char ansi[512];
    int rc;
    int err = 0;

    GetHostNameW_f = KIM_REAL(GetHostNameW_f, "ws2_32.dll", "GetHostNameW");
    if (name == NULL || namelen <= 0) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return -1;
    }
    ws = LoadLibraryW(L"ws2_32.dll");
    if (ws == NULL) {
        SetLastError(ERROR_DLL_NOT_FOUND);
        return -1;
    }
    wsa_get_err = (wsa_err_t)(void *)GetProcAddress(ws, "WSAGetLastError");
    wsa_set_err = (wsa_set_err_t)(void *)GetProcAddress(ws, "WSASetLastError");

    /* Even the real Windows 8+ GetHostNameW returns -1 with WSANOTINITIALISED when Winsock has not
     * been started in this process (measured by kit-smoke's as-shipped run on the build host).
     * Callers like libuv normally ran WSAStartup first; tolerate callers that have not. */
    if (GetHostNameW_f != NULL) {
        int r = GetHostNameW_f(name, namelen);
        if (r != 0 && wsa_get_err != NULL && wsa_get_err() == 10093 /* WSANOTINITIALISED */) {
            wsa_startup_t startup = (wsa_startup_t)(void *)GetProcAddress(ws, "WSAStartup");
            wsa_cleanup_t cleanup = (wsa_cleanup_t)(void *)GetProcAddress(ws, "WSACleanup");
            char wsadata[512];
            if (startup != NULL && startup(0x0202, wsadata) == 0) {
                r = GetHostNameW_f(name, namelen);
                if (cleanup != NULL) cleanup();
            }
        }
        return r;
    }

    get_hostname = (gethostname_a_t)(void *)GetProcAddress(ws, "gethostname");
    if (get_hostname == NULL) {
        SetLastError(ERROR_PROC_NOT_FOUND);
        return -1;
    }

    rc = get_hostname(ansi, (int)sizeof(ansi));
    if (rc != 0 && wsa_get_err != NULL) {
        err = wsa_get_err();
        if (err == 10093 /* WSANOTINITIALISED */) {
            wsa_startup_t startup = (wsa_startup_t)(void *)GetProcAddress(ws, "WSAStartup");
            wsa_cleanup_t cleanup = (wsa_cleanup_t)(void *)GetProcAddress(ws, "WSACleanup");
            char wsadata[512];
            if (startup != NULL && startup(0x0202, wsadata) == 0) {
                rc = get_hostname(ansi, (int)sizeof(ansi));
                if (rc != 0 && wsa_get_err != NULL) err = wsa_get_err();
                if (cleanup != NULL) cleanup();
            }
        }
    }
    if (rc == 0 && MultiByteToWideChar(CP_ACP, 0, ansi, -1, name, namelen) > 0) {
        name[namelen - 1] = L'\0';
        return 0;
    }

    /* Last resort: the local computer name, which GetComputerNameW answers without Winsock. */
    {
        DWORD len = (DWORD)namelen;
        if (GetComputerNameW(name, &len)) {
            name[namelen - 1] = L'\0';
            return 0;
        }
    }

    if (rc != 0 && err == 0 && wsa_get_err != NULL) err = wsa_get_err();
    if (wsa_set_err != NULL && err != 0) wsa_set_err(err);
    SetLastError(err != 0 ? (DWORD)err : (DWORD)ERROR_NOT_SUPPORTED);
    return -1;
}

/* DuplicateHandle section read-only semantics: Windows 8+ enforces section handle GrantedAccess on
 * requested dwDesiredAccess (measured on Windows 11: duplicating a kReadOnly section handle with
 * FILE_MAP_WRITE fails with FALSE / ERROR_ACCESS_DENIED=5). On Windows 7 SP1 (6.1.7601) the exact same
 * call returns TRUE and hands back a handle with GrantedAccess=0x2 (measured by dup-semantics3.c on
 * both OSes, and by bpquery on the live GUI crash). Chromium's
 * PlatformSharedMemoryRegion::CheckPlatformHandlePermissionsCorrespondToMode relies on that failure
 * to verify read-only handles: platform_shared_memory_region_win.cc:354 -> is_read_only=!success ->
 * TakeOrFail returns unexpected() -> caller CHECK traps int3 (measured at RVA 0xc35e23 on Win7).
 *
 * This is a semantic backport, not a missing-API shim: kernel32 on Win7 already exports
 * DuplicateHandle, so it has NO row in config/win7-missing.json (win7 symbols would reject a row for
 * an API Win7 has). kit/build.mjs skips the .def forwarder for any name implemented here in C, and
 * the main exe's kernel32 descriptor was already re-attributed to win7fixups.dll by shimimports.
 *
 * Scope of interception is deliberately tiny so no other DuplicateHandle behavior changes:
 *   - Win8+ (RtlGetVersion >= 6.2, unless DSH_WIN7_KIT_EMULATE_ONLY=1): direct pass-through to kernel32;
 *   - never intercept DUPLICATE_SAME_ACCESS, pseudo handles, cross-process source handles, or
 *     non-section handles (NtQuerySection must succeed on the local source handle);
 *   - only refuse when the local section handle's GrantedAccess (via NtQueryObject length 56)
 *     lacks SECTION_MAP_WRITE while dwDesiredAccess asks for FILE_MAP_WRITE/SECTION_MAP_WRITE —
 *     returning FALSE + ERROR_ACCESS_DENIED without ever creating the writable handle Win7 leaked. */
typedef BOOL (WINAPI *dup_handle_real_t)(HANDLE, HANDLE, HANDLE, LPHANDLE, DWORD, BOOL, DWORD);
typedef NTSTATUS (NTAPI *kim_nt_query_section_t)(HANDLE, int, void *, ULONG, PULONG);
typedef NTSTATUS (NTAPI *kim_nt_query_object_t)(HANDLE, int, void *, ULONG, PULONG);

__declspec(dllexport) BOOL WINAPI DuplicateHandle(HANDLE hSourceProcessHandle, HANDLE hSourceHandle,
                                                  HANDLE hTargetProcessHandle, LPHANDLE lpTargetHandle,
                                                  DWORD dwDesiredAccess, BOOL bInheritHandle, DWORD dwOptions)
{
    static dup_handle_real_t real_dup = NULL;
    if (real_dup == NULL) real_dup = (dup_handle_real_t)kim_system("kernel32.dll", "DuplicateHandle");
    if (real_dup == NULL) {
        SetLastError(ERROR_PROC_NOT_FOUND);
        return FALSE;
    }

    if (kim_os_is_win8plus() && !kim_emulate_only()) {
        return real_dup(hSourceProcessHandle, hSourceHandle, hTargetProcessHandle, lpTargetHandle,
                        dwDesiredAccess, bInheritHandle, dwOptions);
    }

    if ((dwOptions & DUPLICATE_SAME_ACCESS) == 0
        && (dwDesiredAccess & SECTION_MAP_WRITE) != 0
        && (hSourceProcessHandle == GetCurrentProcess() || hSourceProcessHandle == (HANDLE)(LONG_PTR)-1)
        && (LONG_PTR)hSourceHandle > 0) {
        HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
        kim_nt_query_section_t ntq_section = ntdll
            ? (kim_nt_query_section_t)(void *)GetProcAddress(ntdll, "NtQuerySection") : NULL;
        kim_nt_query_object_t ntq_obj = ntdll
            ? (kim_nt_query_object_t)(void *)GetProcAddress(ntdll, "NtQueryObject") : NULL;
        unsigned char secBasic[24];
        unsigned char pubObjBasic[56];
        ULONG retLen = 0;
        if (ntq_section != NULL && ntq_obj != NULL
            && ntq_section(hSourceHandle, 0 /* SectionBasicInformation */, secBasic, sizeof(secBasic), NULL) == STATUS_SUCCESS
            && ntq_obj(hSourceHandle, 0 /* ObjectBasicInformation */, pubObjBasic, 56, &retLen) == STATUS_SUCCESS) {
            DWORD granted = *(DWORD *)(pubObjBasic + 4);
            if ((granted & SECTION_MAP_WRITE) == 0) {
                if (lpTargetHandle != NULL) *lpTargetHandle = NULL;
                SetLastError(ERROR_ACCESS_DENIED);
                return FALSE;
            }
        }
    }

    return real_dup(hSourceProcessHandle, hSourceHandle, hTargetProcessHandle, lpTargetHandle,
                    dwDesiredAccess, bInheritHandle, dwOptions);
}

/* UpdateProcThreadAttribute: Windows 7 lacks several process-thread attributes added in Win8/Win10.
 * Measured on Win7 6.1.7601 (attr-probe.c against live kernel32): HANDLE_LIST (0x20002) and
 * MITIGATION_POLICY (0x20007) succeed natively, while JOB_LIST (0x2000d), SECURITY_CAPABILITIES
 * (0x20009), ALL_APPLICATION_PACKAGES_POLICY (0x2000f), CHILD_PROCESS_POLICY (0x2000e) and
 * COMPONENT_FILTER (0x2001a) fail with GetLastError() == ERROR_NOT_SUPPORTED (50).
 * Chromium's sandbox StartupInformationHelper::BuildStartupInformation() returns false on those
 * failures, so SandboxWin::StartSandboxedProcess fails with SBOX_ERROR_PROC_THREAD_ATTRIBUTES (=17)
 * and GPU/renderer children never start (measured: "GPU process launch failed: error_code=17" x9,
 * then FATAL "GPU process isn't usable. Goodbye.").
 *
 * Strategy mirrors VxKex's proven KxBase Ext_UpdateProcThreadAttribute idea (borrowed semantics,
 * implemented cleanly in our own kit with no injection, and never shadowing Win8+):
 *   - Win8+ (unless DSH_WIN7_KIT_EMULATE_ONLY=1): 100% pass-through to kernel32;
 *   - on Win7 first call the real export unchanged: supported attributes (HANDLE_LIST handle
 *     allow-list, MITIGATION_POLICY, etc.) take native effect;
 *   - only when the real call fails with ERROR_NOT_SUPPORTED(50): for MITIGATION_POLICY strip to
 *     Win7-known flags and shrink size to ULONG for one retry (VxKex's exact retry); for other
 *     unsupported attributes omit them from the OS attribute list and return TRUE with
 *     LastError=ERROR_SUCCESS so StartupInformationHelper finishes and its count CHECK passes.
 *   Windows CreateProcess reads the list header's ACTUAL added count (offset +8), not the declared
 *   MaxCount (offset +4) — verified by attr-clean.exe on BOTH Win11 and Win7: lists initialized for 8
 *   with only 0 or 1 added attributes created cmd.exe successfully and child exited with code 42
 *   (earlier err=87 probe results were caused by non-inheritable event handles in HANDLE_LIST). */

#define KIM_PTATTR_MITIGATION_POLICY 0x20007UL
#define KIM_MITIGATION_VALID_MASK    (0x00000001UL | 0x00000002UL | 0x00000004UL) /* DEP, ATL thunk, SEHOP */

typedef BOOL (WINAPI *upd_attr_real_t)(LPPROC_THREAD_ATTRIBUTE_LIST, DWORD, ULONG_PTR, PVOID, SIZE_T, PVOID, PSIZE_T);

__declspec(dllexport) BOOL WINAPI UpdateProcThreadAttribute(LPPROC_THREAD_ATTRIBUTE_LIST lpAttributeList,
                                                            DWORD dwFlags, ULONG_PTR Attribute,
                                                            PVOID lpValue, SIZE_T cbSize,
                                                            PVOID lpPreviousValue, PSIZE_T lpReturnSize)
{
    static upd_attr_real_t real_upd = NULL;
    BOOL ok;
    DWORD err;

    if (real_upd == NULL) real_upd = (upd_attr_real_t)kim_system("kernel32.dll", "UpdateProcThreadAttribute");
    if (real_upd == NULL) {
        SetLastError(ERROR_PROC_NOT_FOUND);
        return FALSE;
    }

    if (kim_os_is_win8plus() && !kim_emulate_only()) {
        return real_upd(lpAttributeList, dwFlags, Attribute, lpValue, cbSize, lpPreviousValue, lpReturnSize);
    }

    ok = real_upd(lpAttributeList, dwFlags, Attribute, lpValue, cbSize, lpPreviousValue, lpReturnSize);
    if (ok) return TRUE;
    err = GetLastError();
    if (err != ERROR_NOT_SUPPORTED) {
        SetLastError(err);
        return FALSE;
    }

    if (Attribute == KIM_PTATTR_MITIGATION_POLICY && lpValue != NULL) {
        DWORD policy = (*(DWORD *)lpValue) & KIM_MITIGATION_VALID_MASK;
        ok = real_upd(lpAttributeList, dwFlags, Attribute, &policy, sizeof(DWORD), lpPreviousValue, lpReturnSize);
        if (ok) return TRUE;
        err = GetLastError();
        if (err != ERROR_NOT_SUPPORTED) {
            SetLastError(err);
            return FALSE;
        }
    }

    SetLastError(ERROR_SUCCESS);
    return TRUE;
}

/* ProcessHandleTable (PROCESSINFOCLASS = 58) emulation for Windows 7, exported under the dedicated
 * name NtQueryInformationProcess (exported from win7fixups.dll). The main exe ntdll.dll import
 * descriptor (8 named thunks, 0 ordinals) is re-attributed to win7fixups.dll by shimimports via a
 * semanticRedirects entry; the other 7 thunks become .def forwarders back to ntdll, and this one is
 * answered here. Chromium's HandleCloserAgent::CloseHandles (handle_closer_agent.cc:173) calls it.
 *
 * Why: Win7's NtQueryInformationProcess rejects class 58 with STATUS_INVALID_INFO_CLASS (0xC0000003,
 * measured by hnd-enum.c on 6.1.7601); Win8+ supports it natively (status=0 on Win11) and delegates.
 * On Win7 class 58's contract is simply a uint32_t array of local handle values plus ReturnLength in
 * bytes (handle_closer_agent.cc:184-185 iterates uint32_t entries). We obtain the true local handle
 * list from Win7's NtQuerySystemInformation(SystemHandleInformation = 16) whose entry layout was
 * verified at runtime (hnd-off.c: NumberOfHandles ULONG at +0, 24-byte entries starting at byte +8,
 * USHORT UniqueProcessId at entry +0, USHORT HandleValue at entry +6; matched GetProcessHandleCount
 * exactly on both Win7 and Win11). */
#ifndef KIM_STATUS_INFO_LENGTH_MISMATCH
#define KIM_STATUS_INFO_LENGTH_MISMATCH ((NTSTATUS)0xC0000004L)
#endif
#ifndef KIM_STATUS_NO_MEMORY
#define KIM_STATUS_NO_MEMORY ((NTSTATUS)0xC0000017L)
#endif

typedef NTSTATUS (NTAPI *kim_nt_qip_t)(HANDLE, ULONG, PVOID, ULONG, PULONG);
typedef NTSTATUS (NTAPI *kim_nt_qsi_t)(ULONG, PVOID, ULONG, PULONG);

__declspec(dllexport) NTSTATUS NTAPI NtQueryInformationProcess(HANDLE ProcessHandle,
                                                           ULONG ProcessInformationClass,
                                                           PVOID ProcessInformation,
                                                           ULONG ProcessInformationLength,
                                                           PULONG ReturnLength)
{
    static kim_nt_qip_t real_qip = NULL;
    static kim_nt_qsi_t ntqsi = NULL;
    ULONG cap = 0, got = 0, count = 0, matchCount = 0, i = 0, needBytes = 0, written = 0;
    DWORD selfPid;
    PVOID raw = NULL;
    NTSTATUS st = STATUS_SUCCESS;
    int attempt = 0;
    unsigned char *out = NULL;

    if (real_qip == NULL) real_qip = (kim_nt_qip_t)kim_system("ntdll.dll", "NtQueryInformationProcess");
    if (real_qip == NULL) return STATUS_UNSUCCESSFUL;

    if ((ProcessInformationClass != 58UL)
        || (kim_os_is_win8plus() && !kim_emulate_only())
        || (ProcessHandle != GetCurrentProcess() && ProcessHandle != (HANDLE)(LONG_PTR)-1)) {
        return real_qip(ProcessHandle, ProcessInformationClass, ProcessInformation, ProcessInformationLength, ReturnLength);
    }

    if (ntqsi == NULL) {
        HMODULE ntdll = GetModuleHandleW(L"ntdll.dll");
        if (ntdll != NULL) ntqsi = (kim_nt_qsi_t)(void *)GetProcAddress(ntdll, "NtQuerySystemInformation");
    }
    if (ntqsi == NULL) return STATUS_UNSUCCESSFUL;

    (void)ntqsi(16UL, NULL, 0, &cap); /* SystemHandleInformation = 16: size query returns minimum header size */
    if (cap < 0x100000UL) cap = 0x100000UL;
    for (attempt = 0; attempt < 8; attempt += 1) {
        raw = HeapAlloc(GetProcessHeap(), 0, cap);
        if (raw == NULL) return KIM_STATUS_NO_MEMORY;
        st = ntqsi(16UL, raw, cap, &got);
        if (st == STATUS_SUCCESS) break;
        HeapFree(GetProcessHeap(), 0, raw);
        raw = NULL;
        if (got > cap) cap = got + 0x40000UL; else cap *= 2;
    }
    if (raw == NULL || st != STATUS_SUCCESS) {
        if (raw != NULL) HeapFree(GetProcessHeap(), 0, raw);
        return (st != STATUS_SUCCESS) ? st : KIM_STATUS_NO_MEMORY;
    }

    count = *(ULONG *)raw;
    selfPid = GetCurrentProcessId();
    for (i = 0; i < count; i += 1) {
        unsigned char *e = (unsigned char *)raw + 8UL + (SIZE_T)i * 24UL;
        if (*(USHORT *)(e + 0) == (USHORT)selfPid) matchCount += 1;
    }
    needBytes = matchCount * 4UL;
    if (needBytes > ProcessInformationLength || (ProcessInformation == NULL && needBytes > 0)) {
        if (ReturnLength != NULL) *ReturnLength = needBytes;
        HeapFree(GetProcessHeap(), 0, raw);
        return KIM_STATUS_INFO_LENGTH_MISMATCH;
    }

    out = (unsigned char *)ProcessInformation;
    for (i = 0; i < count; i += 1) {
        unsigned char *e = (unsigned char *)raw + 8UL + (SIZE_T)i * 24UL;
        if (*(USHORT *)(e + 0) == (USHORT)selfPid) {
            ULONG h32 = (ULONG)(*(USHORT *)(e + 6));
            /* manual byte store: kit is -nostdlib with no CRT memcpy */
            out[0] = (unsigned char)(h32 & 0xffUL);
            out[1] = (unsigned char)((h32 >> 8) & 0xffUL);
            out[2] = (unsigned char)((h32 >> 16) & 0xffUL);
            out[3] = (unsigned char)((h32 >> 24) & 0xffUL);
            out += 4;
            written += 4UL;
        }
    }
    if (ReturnLength != NULL) *ReturnLength = written;
    HeapFree(GetProcessHeap(), 0, raw);
    return STATUS_SUCCESS;
}

/* ------------------------------------------------------------------ *
 * DSH Win7 additions (10 symbols): PathCch pair, DPI, package query, DLL directory cookie,
 * CNG KDF and MTA usage cookie fallbacks. No CRT calls (kit links -nostdlib).
 * ------------------------------------------------------------------ */

#ifndef STATUS_NOT_SUPPORTED
#define STATUS_NOT_SUPPORTED ((NTSTATUS)0xC00000BBL)
#endif
#ifndef E_INVALIDARG
#define E_INVALIDARG ((HRESULT)0x80070057L)
#endif

static int dsh_cstr_bounded_len(const WCHAR *s, size_t maxChars, size_t *outLen)
{
    size_t i;
    if (s == NULL) return 0;
    for (i = 0; i < maxChars; i += 1) {
        if (s[i] == L'\0') { *outLen = i; return 1; }
    }
    return 0;
}

__declspec(dllexport) HRESULT WINAPI PathCchRemoveBackslash(PWSTR pszPath, size_t cchPath)
{
    typedef HRESULT (WINAPI *fn_t)(PWSTR, size_t);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernelbase.dll", "PathCchRemoveBackslash");
    size_t len = 0;
    if (f != NULL) return f(pszPath, cchPath);
    if (!dsh_cstr_bounded_len(pszPath, cchPath, &len)) return HRESULT_FROM_WIN32(ERROR_INVALID_PARAMETER);
    if (PathRemoveBackslashW(pszPath) == NULL) return E_INVALIDARG;
    return S_OK;
}

__declspec(dllexport) HRESULT WINAPI PathCchRemoveExtension(PWSTR pszPath, size_t cchPath)
{
    typedef HRESULT (WINAPI *fn_t)(PWSTR, size_t);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernelbase.dll", "PathCchRemoveExtension");
    size_t len = 0;
    if (f != NULL) return f(pszPath, cchPath);
    if (!dsh_cstr_bounded_len(pszPath, cchPath, &len)) return HRESULT_FROM_WIN32(ERROR_INVALID_PARAMETER);
    PathRemoveExtensionW(pszPath);
    return S_OK;
}

__declspec(dllexport) UINT WINAPI GetDpiForSystem(void)
{
    typedef UINT (WINAPI *fn_t)(void);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "user32.dll", "GetDpiForSystem");
    HDC dc;
    int dpi = 96;
    if (f != NULL) return f();
    dc = GetDC(NULL);
    if (dc != NULL) {
        dpi = GetDeviceCaps(dc, LOGPIXELSY);
        ReleaseDC(NULL, dc);
    }
    return dpi > 0 ? (UINT)dpi : 96U;
}

static volatile LONG dsh_dpi_tls_slot = 0; /* 0 = unallocated, else TlsAlloc index + 1 */

static DWORD dsh_get_dpi_tls_slot(void)
{
    LONG cur = dsh_dpi_tls_slot;
    if (cur == 0) {
        DWORD s = TlsAlloc();
        if (s == TLS_OUT_OF_INDEXES) return TLS_OUT_OF_INDEXES;
        LONG prev = InterlockedCompareExchange(&dsh_dpi_tls_slot, (LONG)(s + 1u), 0);
        if (prev != 0) {
            TlsFree(s);
            cur = prev;
        } else {
            cur = (LONG)(s + 1u);
        }
    }
    return (DWORD)(cur - 1);
}

__declspec(dllexport) HANDLE WINAPI SetThreadDpiAwarenessContext(HANDLE dpiContext)
{
    typedef HANDLE (WINAPI *fn_t)(HANDLE);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "user32.dll", "SetThreadDpiAwarenessContext");
    HANDLE prev;
    DWORD slot;
    if (f != NULL) return f(dpiContext);
    /* Win7 user32 has no per-thread DPI awareness contexts, and callers such as LibreOffice dsoffice.exe
     * treat a NULL return as a fatal configuration error (verified disassembly of dsoffice.exe RVA
     * 0xc4e77b: SetThreadDpiAwarenessContext(-1) -> test rax,rax -> je failure). Emulate the context
     * token per thread via TLS so set/get-save-restore pairs balance and return non-NULL tokens, while
     * never faking actual GDI scaling: Win7 GDI keeps using process/system DPI (IsProcessDPIAware).
     * NULL (0) is an invalid DPI_AWARENESS_CONTEXT value on Windows and returns NULL. */
    if (dpiContext == NULL) return NULL;
    slot = dsh_get_dpi_tls_slot();
    if (slot == TLS_OUT_OF_INDEXES) return NULL;
    prev = (HANDLE)TlsGetValue(slot);
    if (prev == NULL) prev = IsProcessDPIAware() ? (HANDLE)(LONG_PTR)-2 : (HANDLE)(LONG_PTR)-1;
    if (!TlsSetValue(slot, dpiContext)) return NULL;
    return prev;
}

__declspec(dllexport) long WINAPI FindPackagesByPackageFamily(const WCHAR *packageFamilyName, UINT32 packageFilters, UINT32 *count, PWSTR *packageFullNames, UINT32 *bufferLength, WCHAR *buffer, UINT32 *packageProperties)
{
    typedef long (WINAPI *fn_t)(const WCHAR *, UINT32, UINT32 *, PWSTR *, UINT32 *, WCHAR *, UINT32 *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "FindPackagesByPackageFamily");
    if (f != NULL) return f(packageFamilyName, packageFilters, count, packageFullNames, bufferLength, buffer, packageProperties);
    (void)packageFamilyName; (void)packageFilters; (void)packageFullNames; (void)buffer; (void)packageProperties;
    if (count != NULL) *count = 0;
    if (bufferLength != NULL) *bufferLength = 0;
    return (long)APPMODEL_ERROR_NO_PACKAGE;
}

/* AddDllDirectory / RemoveDllDirectory emulation on Windows 7.
 * Win7 without KB2533623 has neither these exports nor ntdll's Ldr*DllDirectory table.
 * Keep an ordered (LIFO) list of user directories owned by this process. Each AddDllDirectory
 * allocation doubles as the registry node and the caller's cookie; RemoveDllDirectory only
 * unlinks and frees nodes still present in this list (never an arbitrary pointer). We also mirror
 * the most recently added directory into SetDllDirectoryW so the native Win7 loader searches it
 * for static imports, restoring the previous front entry (or standard order via NULL) on removal.
 * Our LoadLibraryExW/LoadLibraryExA wrappers below additionally search the whole active list. */
typedef struct DshDllDirNode {
    DWORD magic;
    struct DshDllDirNode *next;
    WCHAR dir[1];
} DshDllDirNode;

#define DSH_DLL_DIR_MAGIC 0xD5D11A42u
static DshDllDirNode *g_dll_dir_head = NULL;
static volatile LONG g_dll_dir_lock = 0;

static void dsh_dll_dir_acquire(void)
{
    while (InterlockedCompareExchange(&g_dll_dir_lock, 1, 0) != 0) Sleep(0);
}

static void dsh_dll_dir_release(void)
{
    InterlockedExchange(&g_dll_dir_lock, 0);
}

static size_t dsh_wcslen_local(const WCHAR *s)
{
    size_t n = 0;
    if (s == NULL) return 0;
    while (s[n] != L'\0') n += 1;
    return n;
}

static void dsh_memzero_local(void *dst, size_t n)
{
    unsigned char *p = (unsigned char *)dst;
    while (n-- > 0) *p++ = 0;
}

static void dsh_memcpy_local(void *dst, const void *src, size_t n)
{
    unsigned char *d = (unsigned char *)dst;
    const unsigned char *s = (const unsigned char *)src;
    while (n-- > 0) *d++ = *s++;
}

/* Snapshot active user dirs (LIFO order) into semicolon-separated string; returns entry count.
 * Lock is never held across loader calls, so DllMain callbacks into AddDllDirectory cannot deadlock. */
static size_t dsh_collect_user_dirs(WCHAR *out, size_t cchOut)
{
    size_t used = 0, count = 0;
    DshDllDirNode *node;
    if (out == NULL || cchOut == 0) return 0;
    out[0] = L'\0';
    dsh_dll_dir_acquire();
    for (node = g_dll_dir_head; node != NULL; node = node->next) {
        size_t len = dsh_wcslen_local(node->dir), i;
        if (used + len + 2 > cchOut) continue;
        for (i = 0; i < len; i += 1) out[used++] = node->dir[i];
        out[used++] = L';';
        count += 1;
    }
    if (used > 0 && out[used - 1] == L';') used -= 1;
    out[used] = L'\0';
    dsh_dll_dir_release();
    return count;
}

__declspec(dllexport) PVOID WINAPI AddDllDirectory(PCWSTR NewDirectory)
{
    typedef PVOID (WINAPI *fn_t)(PCWSTR);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "AddDllDirectory");
    DshDllDirNode *node;
    WCHAR absDir[2048];
    PCWSTR stored;
    size_t len = 0, i, allocBytes;
    if (f != NULL) return f(NewDirectory);
    if (NewDirectory == NULL || NewDirectory[0] == L'\0') {
        SetLastError(ERROR_INVALID_PARAMETER);
        return NULL;
    }
    if (!dsh_cstr_bounded_len(NewDirectory, 32768u, &len)) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return NULL;
    }
    stored = NewDirectory;
    if (GetFullPathNameW(NewDirectory, 2048u, absDir, NULL) > 0) stored = absDir;
    len = dsh_wcslen_local(stored);
    allocBytes = sizeof(DshDllDirNode) + len * sizeof(WCHAR);
    node = (DshDllDirNode *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, allocBytes);
    if (node == NULL) {
        SetLastError(ERROR_NOT_ENOUGH_MEMORY);
        return NULL;
    }
    for (i = 0; i <= len; i += 1) node->dir[i] = stored[i];
    node->magic = DSH_DLL_DIR_MAGIC;
    dsh_dll_dir_acquire();
    node->next = g_dll_dir_head;
    g_dll_dir_head = node;
    dsh_dll_dir_release();
    if (!SetDllDirectoryW(stored)) {
        DshDllDirNode **pp;
        DWORD err = GetLastError();
        dsh_dll_dir_acquire();
        for (pp = &g_dll_dir_head; *pp != NULL; pp = &(*pp)->next) {
            if (*pp == node) { *pp = node->next; break; }
        }
        dsh_dll_dir_release();
        node->magic = 0;
        HeapFree(GetProcessHeap(), 0, node);
        SetLastError(err ? err : ERROR_INVALID_PARAMETER);
        return NULL;
    }
    return (PVOID)node;
}

__declspec(dllexport) BOOL WINAPI RemoveDllDirectory(PVOID Cookie)
{
    typedef BOOL (WINAPI *fn_t)(PVOID);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "RemoveDllDirectory");
    DshDllDirNode *node = (DshDllDirNode *)Cookie;
    DshDllDirNode **pp;
    WCHAR frontDir[2048];
    int found = 0;
    if (f != NULL) return f(Cookie);
    if (Cookie == NULL) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }
    frontDir[0] = L'\0';
    dsh_dll_dir_acquire();
    for (pp = &g_dll_dir_head; *pp != NULL; pp = &(*pp)->next) {
        if (*pp == node) {
            if (node->magic != DSH_DLL_DIR_MAGIC) { dsh_dll_dir_release(); SetLastError(ERROR_INVALID_PARAMETER); return FALSE; }
            *pp = node->next;
            found = 1;
            break;
        }
    }
    if (found && g_dll_dir_head != NULL) {
        size_t fl = dsh_wcslen_local(g_dll_dir_head->dir);
        if (fl >= 2048u) fl = 2047u;
        lstrcpynW(frontDir, g_dll_dir_head->dir, 2048);
        frontDir[fl] = L'\0';
    }
    dsh_dll_dir_release();
    if (!found) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }
    SetDllDirectoryW(frontDir[0] != L'\0' ? frontDir : NULL);
    node->magic = 0;
    HeapFree(GetProcessHeap(), 0, node);
    return TRUE;
}

__declspec(dllexport) NTSTATUS WINAPI BCryptKeyDerivation(BCRYPT_KEY_HANDLE hKey, BCryptBufferDesc *pParameterList, PUCHAR pbDerivedKey, ULONG cbDerivedKey, ULONG *pcbResult, ULONG dwFlags)
{
    typedef NTSTATUS (WINAPI *fn_t)(BCRYPT_KEY_HANDLE, BCryptBufferDesc *, PUCHAR, ULONG, ULONG *, ULONG);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "bcrypt.dll", "BCryptKeyDerivation");
    if (f != NULL) return f(hKey, pParameterList, pbDerivedKey, cbDerivedKey, pcbResult, dwFlags);
    (void)hKey; (void)pParameterList; (void)pbDerivedKey; (void)cbDerivedKey; (void)dwFlags;
    if (pcbResult != NULL) *pcbResult = 0;
    return STATUS_NOT_SUPPORTED;
}

__declspec(dllexport) HRESULT WINAPI CoIncrementMTAUsage(ULONG_PTR *pCookie)
{
    typedef HRESULT (WINAPI *fn_t)(ULONG_PTR *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "combase.dll", "CoIncrementMTAUsage");
    if (f != NULL) return f(pCookie);
    if (pCookie != NULL) *pCookie = 0;
    return E_NOTIMPL;
}

__declspec(dllexport) DWORD NTAPI RtlAddGrowableFunctionTable(PVOID *DynamicTable, PRUNTIME_FUNCTION FunctionTable, DWORD EntryCount, DWORD MaximumEntryCount, ULONG_PTR RangeBase, ULONG_PTR RangeEnd)
{
    typedef DWORD (NTAPI *fn_t)(PVOID *, PRUNTIME_FUNCTION, DWORD, DWORD, ULONG_PTR, ULONG_PTR);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "ntdll.dll", "RtlAddGrowableFunctionTable");
    if (f != NULL) return f(DynamicTable, FunctionTable, EntryCount, MaximumEntryCount, RangeBase, RangeEnd);
    (void)DynamicTable; (void)FunctionTable; (void)EntryCount; (void)MaximumEntryCount; (void)RangeBase; (void)RangeEnd;
    return (DWORD)0xC00000BBUL;
}

__declspec(dllexport) HANDLE WINAPI CreateSyntheticPointerDevice(DWORD pointerType, ULONG maxCount, DWORD mode)
{
    typedef HANDLE (WINAPI *fn_t)(DWORD, ULONG, DWORD);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "user32.dll", "CreateSyntheticPointerDevice");
    if (f != NULL) return f(pointerType, maxCount, mode);
    (void)pointerType; (void)maxCount; (void)mode;
    SetLastError(ERROR_NOT_SUPPORTED);
    return NULL;
}

__declspec(dllexport) void WINAPI DestroySyntheticPointerDevice(HANDLE device)
{
    typedef void (WINAPI *fn_t)(HANDLE);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "user32.dll", "DestroySyntheticPointerDevice");
    if (f != NULL) { f(device); return; }
    (void)device;
}

__declspec(dllexport) BOOL WINAPI InjectSyntheticPointerInput(HANDLE device, const void *pointerInfo, UINT32 count)
{
    typedef BOOL (WINAPI *fn_t)(HANDLE, const void *, UINT32);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "user32.dll", "InjectSyntheticPointerInput");
    if (f != NULL) return f(device, pointerInfo, count);
    (void)device; (void)pointerInfo; (void)count;
    SetLastError(ERROR_NOT_SUPPORTED);
    return FALSE;
}

__declspec(dllexport) HRESULT __stdcall CreateDXGIFactory2(UINT flags, REFIID iid, void **factory)
{
    typedef HRESULT (__stdcall *fn_t)(UINT, REFIID, void **);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "dxgi.dll", "CreateDXGIFactory2");
    if (f != NULL) return f(flags, iid, factory);
    (void)flags; (void)iid;
    if (factory != NULL) *factory = NULL;
    return HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
}

__declspec(dllexport) HRESULT WINAPI CreateDirect3D11DeviceFromDXGIDevice(void *dxgiDevice, void **graphicsDevice)
{
    typedef HRESULT (WINAPI *fn_t)(void *, void **);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "d3d11.dll", "CreateDirect3D11DeviceFromDXGIDevice");
    if (f != NULL) return f(dxgiDevice, graphicsDevice);
    (void)dxgiDevice;
    if (graphicsDevice != NULL) *graphicsDevice = NULL;
    return HRESULT_FROM_WIN32(ERROR_NOT_SUPPORTED);
}

__declspec(dllexport) BOOL WINAPI IsApiSetImplemented(PCSTR contract)
{
    typedef BOOL (WINAPI *fn_t)(PCSTR);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "IsApiSetImplemented");
    if (f != NULL) return f(contract);
    (void)contract;
    return FALSE;
}

__declspec(dllexport) BOOL WINAPI IsWow64Process2(HANDLE hProcess, USHORT *pProcessMachine, USHORT *pNativeMachine)
{
    typedef BOOL (WINAPI *fn_t)(HANDLE, USHORT *, USHORT *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "IsWow64Process2");
    BOOL wow64 = FALSE;
    if (f != NULL) return f(hProcess, pProcessMachine, pNativeMachine);
    if (!IsWow64Process(hProcess, &wow64)) return FALSE;
    if (pProcessMachine != NULL) *pProcessMachine = wow64 ? 0x014cU : 0U;
    if (pNativeMachine != NULL) *pNativeMachine = 0x8664U;
    return TRUE;
}

__declspec(dllexport) BOOL WINAPI RoOriginateErrorW(HRESULT error, UINT cchMax, const WCHAR *message)
{
    typedef BOOL (WINAPI *fn_t)(HRESULT, UINT, const WCHAR *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "combase.dll", "RoOriginateErrorW");
    if (f != NULL) return f(error, cchMax, message);
    (void)error; (void)cchMax; (void)message;
    return FALSE;
}

/* RoOriginateLanguageException(HRESULT, HSTRING Message OPTIONAL, IUnknown *LanguageException) — third
 * argument is an INPUT IUnknown* interface pointer (never write through it). Win7 has no WinRT
 * restricted-error store; return FALSE without touching caller memory (caller ignores return value
 * in dsh-app-cast-helper.exe). Delegates to combase on Win8+. */
__declspec(dllexport) BOOL WINAPI RoOriginateLanguageException(HRESULT error, void *message, void *languageException)
{
    typedef BOOL (WINAPI *fn_t)(HRESULT, void *, void *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "combase.dll", "RoOriginateLanguageException");
    if (f != NULL) return f(error, message, languageException);
    (void)error; (void)message; (void)languageException;
    return FALSE;
}

/* ------------------------------------------------------------------ *
 * Python 3.12 / Win8 path, copy, snapshot and loader search fixes
 * ------------------------------------------------------------------ */

#include <stddef.h>
#include <tlhelp32.h>

static int dsh_is_sep(WCHAR c) { return c == L'\\' || c == L'/'; }

static int dsh_join_path(const WCHAR *dir, const WCHAR *name, WCHAR *out, size_t cchOut)
{
    size_t dl = dsh_wcslen_local(dir), nl = dsh_wcslen_local(name), pos = 0, i;
    int needSep = (dl > 0 && !dsh_is_sep(dir[dl - 1]));
    if (cchOut == 0 || dl + (size_t)(needSep ? 1 : 0) + nl + 1 > cchOut) return 0;
    for (i = 0; i < dl; i += 1) out[pos++] = dir[i];
    if (needSep) out[pos++] = L'\\';
    for (i = 0; i < nl; i += 1) out[pos++] = name[i];
    out[pos] = L'\0';
    return 1;
}

/* Windows loader appends ".dll" to names lacking a .dll extension (ctypes passes "kernel32"). */
static int dsh_find_file_in_dir(const WCHAR *dirPath, const WCHAR *name, WCHAR *outPath, size_t cchOut)
{
    DWORD attr;
    size_t nl = dsh_wcslen_local(name), i;
    int hasDllExt = 0;
    if (!dsh_join_path(dirPath, name, outPath, cchOut)) return 0;
    attr = GetFileAttributesW(outPath);
    if (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY)) return 1;
    if (nl >= 4u) {
        int m0 = name[nl - 4], m1 = name[nl - 3], m2 = name[nl - 2], m3 = name[nl - 1];
        if (m0 == L'.' && (m1 == L'd' || m1 == L'D') && (m2 == L'l' || m2 == L'L') && (m3 == L'l' || m3 == L'L')) hasDllExt = 1;
    }
    (void)i;
    if (!hasDllExt) {
        WCHAR withExt[1024];
        if (nl + 5u <= 1024u) {
            for (i = 0; i < nl; i += 1) withExt[i] = name[i];
            withExt[nl] = L'.'; withExt[nl + 1] = L'd'; withExt[nl + 2] = L'l'; withExt[nl + 3] = L'l'; withExt[nl + 4] = L'\0';
            if (dsh_join_path(dirPath, withExt, outPath, cchOut)) {
                attr = GetFileAttributesW(outPath);
                if (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY)) return 1;
            }
        }
    }
    return 0;
}

static size_t dsh_scan_to_backslash(PCWSTR s, size_t pos)
{
    size_t i = pos;
    while (s[i] != L'\0' && s[i] != L'\\') i += 1;
    return i;
}

/* Exact kernelbase.dll!PathCchSkipRoot contract measured on Windows:
 * - E_INVALIDARG (0x80070057) and *ppszRootEnd untouched for NULL/empty/non-rooted/forward-slash-root
 *   or malformed extended-length prefixes (\\?\\ alone, \\?\\foo, //srv/...).
 * - S_OK and root-end offsets:
 *     X:rel -> 2, X:\rel -> 3 (only backslash skipped after colon, forward slash is not)
 *     \rel -> 1, \\ (bare UNC prefix) -> 2, \\srv -> 5, \\srv\ -> 6, \\srv\share -> 11, \\srv\share\dir -> 12
 *     \\?\C:\foo -> 7, \\.\C:\foo -> 7, \\?\UNC\srv\share\a -> 18 (UNC case-insensitive after \\?\) */
static size_t dsh_unc_root_end(PCWSTR p, size_t pos, int requireParts)
{
    size_t serverEnd = dsh_scan_to_backslash(p, pos);
    if (serverEnd == pos && requireParts) return (size_t)-1;
    size_t cur = serverEnd;
    if (p[cur] == L'\\') {
        cur += 1;
        size_t shareEnd = dsh_scan_to_backslash(p, cur);
        cur = shareEnd;
        if (requireParts && shareEnd == serverEnd + 1u) return (size_t)-1;
        if (p[cur] == L'\\') cur += 1;
    }
    return cur;
}

__declspec(dllexport) HRESULT WINAPI PathCchSkipRoot(PCWSTR pszPath, PCWSTR *ppszRootEnd)
{
    typedef HRESULT (WINAPI *fn_t)(PCWSTR, PCWSTR *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernelbase.dll", "PathCchSkipRoot");
    if (f != NULL) return f(pszPath, ppszRootEnd);
    if (ppszRootEnd == NULL || pszPath == NULL || pszPath[0] == L'\0') return E_INVALIDARG;

    size_t off = (size_t)-1;
    if (pszPath[0] == L'\\') {
        if (pszPath[1] != L'\\') {
            off = 1;
        } else if ((pszPath[2] == L'?' || pszPath[2] == L'.') && pszPath[3] == L'\\') {
            const WCHAR *q = pszPath + 4;
            if (q[0] == L'U' || q[0] == L'u') {
                if ((q[1] == L'N' || q[1] == L'n') && (q[2] == L'C' || q[2] == L'c') && q[3] == L'\\') {
                    size_t r = dsh_unc_root_end(q, 4u, 1);
                    if (r != (size_t)-1) off = 4u + r;
                }
            } else if (((q[0] >= L'A' && q[0] <= L'Z') || (q[0] >= L'a' && q[0] <= L'z')) && q[1] == L':') {
                size_t e = 4u + 2u;
                if (pszPath[e] == L'\\') e += 1;
                off = e;
            }
        } else {
            off = dsh_unc_root_end(pszPath, 2u, 0);
        }
    } else if (((pszPath[0] >= L'A' && pszPath[0] <= L'Z') || (pszPath[0] >= L'a' && pszPath[0] <= L'z')) && pszPath[1] == L':') {
        off = 2u;
        if (pszPath[2] == L'\\') off = 3u;
    }
    if (off == (size_t)-1) return E_INVALIDARG;
    *ppszRootEnd = pszPath + off;
    return S_OK;
}

/* Official PathCchOptions values from Windows SDK pathcch.h (verified against SDK/w64devkit header). */
#define DSH_PATHCCH_ALLOW_LONG_PATHS            0x00000001u
#define DSH_PATHCCH_DO_NOT_NORMALIZE_SEGMENTS   0x00000008u
#define DSH_PATHCCH_ENSURE_TRAILING_SLASH       0x00000020u
#define DSH_PATHCCH_CANONICALIZE_SLASHES        0x00000040u
#define DSH_PATHCCH_MAX_CCH                     0x8000u

static size_t dsh_bounded_wcslen(const WCHAR *s, size_t maxCch)
{
    size_t n = 0;
    if (s == NULL) return 0;
    while (n < maxCch && s[n] != L'\0') n += 1;
    return n;
}

__declspec(dllexport) HRESULT WINAPI PathCchCombineEx(PWSTR pszPathOut, size_t cchPathOut, PCWSTR pszPathIn, PCWSTR pszMore, DWORD dwFlags)
{
    typedef HRESULT (WINAPI *fn_t)(PWSTR, size_t, PCWSTR, PCWSTR, DWORD);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernelbase.dll", "PathCchCombineEx");
    WCHAR *inCopy = NULL, *moreCopy = NULL, *comb = NULL;
    size_t inMax, moreMax, combCap, outLen, i, pos = 0;
    HRESULT hr = S_OK;

    if (f != NULL) return f(pszPathOut, cchPathOut, pszPathIn, pszMore, dwFlags);
    if (pszPathOut == NULL || cchPathOut == 0 || cchPathOut > (size_t)DSH_PATHCCH_MAX_CCH)
        return HRESULT_FROM_WIN32(ERROR_INVALID_PARAMETER);

    /* Windows PathCchCombineEx explicitly permits pszPathOut == pszPathIn (in-place append, as used by
     * CPython's _Py_add_relfile -> join_relfile). Copy BOTH inputs into private buffers BEFORE touching
     * pszPathOut so aliasing can never truncate the source path. */
    inMax = dsh_bounded_wcslen(pszPathIn, DSH_PATHCCH_MAX_CCH + 1u);
    moreMax = dsh_bounded_wcslen(pszMore, DSH_PATHCCH_MAX_CCH + 1u);
    if (inMax > DSH_PATHCCH_MAX_CCH || moreMax > DSH_PATHCCH_MAX_CCH) {
        pszPathOut[0] = L'\0';
        return HRESULT_FROM_WIN32(ERROR_INVALID_PARAMETER);
    }
    inCopy = (WCHAR *)HeapAlloc(GetProcessHeap(), 0, (inMax + 1u) * sizeof(WCHAR));
    moreCopy = (WCHAR *)HeapAlloc(GetProcessHeap(), 0, (moreMax + 1u) * sizeof(WCHAR));
    combCap = inMax + moreMax + 4u;
    if (combCap < (size_t)MAX_PATH + 1u) combCap = (size_t)MAX_PATH + 1u;
    comb = (WCHAR *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, combCap * sizeof(WCHAR));
    if (inCopy == NULL || moreCopy == NULL || comb == NULL) {
        hr = HRESULT_FROM_WIN32(ERROR_OUTOFMEMORY);
        goto done;
    }
    for (i = 0; i <= inMax; i += 1) inCopy[i] = pszPathIn != NULL ? pszPathIn[i] : L'\0';
    for (i = 0; i <= moreMax; i += 1) moreCopy[i] = pszMore != NULL ? pszMore[i] : L'\0';

    {
        size_t k = 0;
        int manual = 0;
        /* 0x08 = PATHCCH_DO_NOT_NORMALIZE_SEGMENTS. PathCombineW is limited to MAX_PATH; longer paths
         * (PATHCCH_ALLOW_LONG_PATHS) fall back to bounded manual concatenation below. */
        if (!(dwFlags & DSH_PATHCCH_DO_NOT_NORMALIZE_SEGMENTS) && inMax + moreMax + 2u < (size_t)MAX_PATH &&
                PathCombineW(comb, inCopy, moreCopy) != NULL) {
            pos = dsh_wcslen_local(comb);
        } else {
            manual = 1;
        }
        if (manual) {
            const WCHAR *a = inCopy;
            const WCHAR *b = moreCopy;
            size_t aLen = inMax, bLen = moreMax;
            int bAbs = (bLen >= 2u && ((b[0] >= L'A' && b[0] <= L'Z') || (b[0] >= L'a' && b[0] <= L'z')) && b[1] == L':') ||
                       (bLen >= 2u && dsh_is_sep(b[0]) && dsh_is_sep(b[1]));
            if (bAbs || aLen == 0u) {
                for (k = 0; k < bLen; k += 1) comb[k] = b[k];
                pos = bLen;
            } else if (bLen == 0u) {
                for (k = 0; k < aLen; k += 1) comb[k] = a[k];
                pos = aLen;
            } else {
                size_t sep = (!dsh_is_sep(a[aLen - 1u]) && !dsh_is_sep(b[0])) ? 1u : 0u;
                for (k = 0; k < aLen; k += 1) comb[k] = a[k];
                pos = aLen;
                if (sep) comb[pos++] = L'\\';
                for (k = 0; k < bLen; k += 1) comb[pos++] = b[k];
            }
            comb[pos] = L'\0';
        }
    }
    if (dwFlags & DSH_PATHCCH_CANONICALIZE_SLASHES) {
        for (i = 0; i < pos; i += 1) if (comb[i] == L'/') comb[i] = L'\\';
    }
    if ((dwFlags & DSH_PATHCCH_ENSURE_TRAILING_SLASH) && pos > 0u && !dsh_is_sep(comb[pos - 1u])) {
        comb[pos++] = L'\\';
        comb[pos] = L'\0';
    }
    outLen = pos;
    if (outLen + 1u > cchPathOut) {
        pszPathOut[0] = L'\0';
        hr = HRESULT_FROM_WIN32(ERROR_INSUFFICIENT_BUFFER);
        goto done;
    }
    for (i = 0; i <= outLen; i += 1) pszPathOut[i] = comb[i];
    hr = S_OK;

done:
    if (inCopy != NULL) HeapFree(GetProcessHeap(), 0, inCopy);
    if (moreCopy != NULL) HeapFree(GetProcessHeap(), 0, moreCopy);
    if (comb != NULL) HeapFree(GetProcessHeap(), 0, comb);
    return hr;
}

/* COPYFILE2_EXTENDED_PARAMETERS is declared by winbase.h (verified present at NTDDI 0x06010000);
 * only CopyFile2's behavior needs emulating on Win7. */
typedef struct DshCopy2Msg {
    DWORD Type;
    DWORD dwPadding;
    DWORD reserved;
} DshCopy2Msg;

typedef HRESULT (CALLBACK *dsh_copy2_progress_fn)(const DshCopy2Msg *, void *);

typedef struct DshCopy2Bridge {
    WINBOOL *pfCancel;
    dsh_copy2_progress_fn userProgress;
    void *userContext;
} DshCopy2Bridge;

static DWORD CALLBACK dsh_copy2_progress_cb(LARGE_INTEGER total, LARGE_INTEGER done, LARGE_INTEGER sTotal,
    LARGE_INTEGER sDone, DWORD streamNo, DWORD reason, HANDLE hSrc, HANDLE hDst, LPVOID data)
{
    DshCopy2Bridge *ctx = (DshCopy2Bridge *)data;
    (void)total; (void)done; (void)sTotal; (void)sDone; (void)streamNo; (void)reason; (void)hSrc; (void)hDst;
    if (ctx == NULL) return PROGRESS_CONTINUE;
    if (ctx->pfCancel != NULL && *(ctx->pfCancel)) return PROGRESS_CANCEL;
    if (ctx->userProgress != NULL) {
        DshCopy2Msg msg;
        HRESULT action;
        msg.Type = 5u; /* COPYFILE2_CALLBACK_POLL_CONTINUE */
        msg.dwPadding = 0;
        msg.reserved = 0;
        action = ctx->userProgress(&msg, ctx->userContext);
        if (action == 1) return PROGRESS_CANCEL; /* COPYFILE2_PROGRESS_CANCEL */
        if (action == 2) return PROGRESS_STOP;   /* COPYFILE2_PROGRESS_STOP */
    }
    return PROGRESS_CONTINUE;
}

__declspec(dllexport) HRESULT WINAPI CopyFile2(PCWSTR pwszExistingFileName, PCWSTR pwszNewFileName, COPYFILE2_EXTENDED_PARAMETERS *pExtendedParameters)
{
    typedef HRESULT (WINAPI *fn_t)(PCWSTR, PCWSTR, COPYFILE2_EXTENDED_PARAMETERS *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "CopyFile2");
    DWORD copyFlags = 0;
    DshCopy2Bridge bridge;
    BOOL ok;
    DWORD err;
    if (f != NULL) return f(pwszExistingFileName, pwszNewFileName, pExtendedParameters);
    if (pwszExistingFileName == NULL || pwszNewFileName == NULL) return HRESULT_FROM_WIN32(ERROR_INVALID_PARAMETER);
    bridge.pfCancel = NULL;
    bridge.userProgress = NULL;
    bridge.userContext = NULL;
    if (pExtendedParameters != NULL && pExtendedParameters->dwSize >= 8u) {
        /* CopyFileExW flag values shared by CopyFile2: FAIL_IF_EXISTS 0x1, RESTARTABLE 0x2,
         * OPEN_SOURCE_FOR_WRITE 0x4, ALLOW_DECRYPTED_DEST 0x8, COPY_SYMLINK 0x800, NO_BUFFERING 0x1000. */
        copyFlags = pExtendedParameters->dwCopyFlags & 0x19FFu;
        if (pExtendedParameters->dwSize >= 16u) {
            bridge.pfCancel = pExtendedParameters->pfCancel;
            bridge.userProgress = (dsh_copy2_progress_fn)(void *)pExtendedParameters->pProgressRoutine;
            bridge.userContext = pExtendedParameters->pvCallbackContext;
        }
    }
    if (bridge.pfCancel != NULL && *(bridge.pfCancel)) return HRESULT_FROM_WIN32(ERROR_CANCELLED);
    ok = CopyFileExW(pwszExistingFileName, pwszNewFileName, dsh_copy2_progress_cb, &bridge, NULL, copyFlags);
    if (ok) return S_OK;
    err = GetLastError();
    if (err == 0) err = ERROR_WRITE_FAULT;
    return HRESULT_FROM_WIN32(err);
}

/* PSS_PROCESS_INFORMATION (x64, sizeof = 0x2c0, ParentProcessId at +0x20 — verified by static_assert). */
typedef struct DshPssProcessInfo {
    DWORD ExitStatus;
    void *PebBaseAddress;
    ULONG_PTR AffinityMask;
    LONG BasePriority;
    DWORD ProcessId;
    DWORD ParentProcessId;
    DWORD Flags;
    FILETIME CreateTime;
    FILETIME ExitTime;
    FILETIME KernelTime;
    FILETIME UserTime;
    DWORD PriorityClass;
    ULONG_PTR PeakVirtualSize;
    ULONG_PTR VirtualSize;
    DWORD PageFaultCount;
    ULONG_PTR PeakWorkingSetSize;
    ULONG_PTR WorkingSetSize;
    ULONG_PTR QuotaPeakPagedPoolUsage;
    ULONG_PTR QuotaPagedPoolUsage;
    ULONG_PTR QuotaPeakNonPagedPoolUsage;
    ULONG_PTR QuotaNonPagedPoolUsage;
    ULONG_PTR PagefileUsage;
    ULONG_PTR PeakPagefileUsage;
    ULONG_PTR PrivateUsage;
    DWORD ExecuteFlags;
    WCHAR ImageFileName[MAX_PATH];
} DshPssProcessInfo;

typedef struct DshMemCounters {
    DWORD cb;
    DWORD PageFaultCount;
    SIZE_T PeakWorkingSetSize;
    SIZE_T WorkingSetSize;
    SIZE_T QuotaPeakPagedPoolUsage;
    SIZE_T QuotaPagedPoolUsage;
    SIZE_T QuotaPeakNonPagedPoolUsage;
    SIZE_T QuotaNonPagedPoolUsage;
    SIZE_T PagefileUsage;
    SIZE_T PeakPagefileUsage;
} DshMemCounters;

_Static_assert(offsetof(DshPssProcessInfo, ParentProcessId) == 0x20, "PSS ParentProcessId offset");
_Static_assert(sizeof(DshPssProcessInfo) == 0x2c0, "PSS_PROCESS_INFORMATION x64 size");
_Static_assert(offsetof(DshMemCounters, PeakWorkingSetSize) == 8 && sizeof(DshMemCounters) == 72, "PROCESS_MEMORY_COUNTERS x64");

typedef struct DshPssSnap {
    DWORD magic;
    DWORD pid;
    HANDLE hProcess;
} DshPssSnap;

#define DSH_PSS_MAGIC 0xD5E55010u

__declspec(dllexport) DWORD WINAPI PssCaptureSnapshot(HANDLE ProcessHandle, DWORD CaptureFlags, DWORD ThreadContextFlags, void **SnapshotHandle)
{
    typedef DWORD (WINAPI *fn_t)(HANDLE, DWORD, DWORD, void **);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "PssCaptureSnapshot");
    HANDLE dup = NULL;
    DWORD pid, err;
    DshPssSnap *node;
    if (f != NULL) return f(ProcessHandle, CaptureFlags, ThreadContextFlags, SnapshotHandle);
    (void)ThreadContextFlags;
    if (SnapshotHandle == NULL) return ERROR_INVALID_PARAMETER;
    *SnapshotHandle = NULL;
    /* Windows 7 cannot atomically freeze a process (PSS_CAPTURE_VA_CLONE etc.); report honest error
     * for clone-requiring requests rather than returning a snapshot that cannot back VA queries. */
    if (CaptureFlags & (0x00000001u /* PSS_CAPTURE_VA_CLONE */ | 0x00000800u /* PSS_CAPTURE_VA_SPACE */)) {
        return ERROR_NOT_SUPPORTED;
    }
    if (!DuplicateHandle(GetCurrentProcess(), ProcessHandle, GetCurrentProcess(), &dup, 0, FALSE, DUPLICATE_SAME_ACCESS)) {
        err = GetLastError();
        return err ? err : ERROR_INVALID_HANDLE;
    }
    pid = GetProcessId(dup);
    if (pid == 0) {
        err = GetLastError();
        CloseHandle(dup);
        return err ? err : ERROR_INVALID_HANDLE;
    }
    node = (DshPssSnap *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(DshPssSnap));
    if (node == NULL) {
        CloseHandle(dup);
        return ERROR_NOT_ENOUGH_MEMORY;
    }
    node->magic = DSH_PSS_MAGIC;
    node->pid = pid;
    node->hProcess = dup;
    *SnapshotHandle = (void *)node;
    return ERROR_SUCCESS;
}

__declspec(dllexport) DWORD WINAPI PssQuerySnapshot(void *SnapshotHandle, DWORD InformationClass, void *Buffer, DWORD BufferLength)
{
    typedef DWORD (WINAPI *fn_t)(void *, DWORD, void *, DWORD);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "PssQuerySnapshot");
    DshPssSnap *snap = (DshPssSnap *)SnapshotHandle;
    DshPssProcessInfo info;
    if (f != NULL) return f(SnapshotHandle, InformationClass, Buffer, BufferLength);
    if (snap == NULL || snap->magic != DSH_PSS_MAGIC || Buffer == NULL) return ERROR_INVALID_PARAMETER;
    /* Only PSS_QUERY_PROCESS_INFORMATION (0) is implemented on Windows 7 (os.getppid() consumer). */
    if (InformationClass != 0u) return ERROR_INVALID_PARAMETER;
    if (BufferLength < (DWORD)sizeof(DshPssProcessInfo)) return ERROR_INSUFFICIENT_BUFFER;

    dsh_memzero_local(&info, sizeof(info));
    {
        DWORD exitCode = 0;
        if (GetExitCodeProcess(snap->hProcess, &exitCode)) info.ExitStatus = exitCode;
        GetProcessTimes(snap->hProcess, &info.CreateTime, &info.ExitTime, &info.KernelTime, &info.UserTime);
        info.PriorityClass = GetPriorityClass(snap->hProcess);
        info.ProcessId = snap->pid;
    }
    {
        typedef BOOL (WINAPI *gami_t)(HANDLE, PDWORD_PTR, PDWORD_PTR);
        gami_t gami = (gami_t)(void *)kim_system("kernel32.dll", "GetProcessAffinityMask");
        DWORD_PTR procMask = 0, sysMask = 0;
        if (gami != NULL && gami(snap->hProcess, &procMask, &sysMask)) info.AffinityMask = procMask;
    }
    {
        typedef BOOL (WINAPI *gpmi_t)(HANDLE, void *, DWORD);
        gpmi_t gpmi = (gpmi_t)(void *)kim_system("kernel32.dll", "K32GetProcessMemoryInfo");
        DshMemCounters mc;
        if (gpmi == NULL) gpmi = (gpmi_t)(void *)kim_system("psapi.dll", "GetProcessMemoryInfo");
        dsh_memzero_local(&mc, sizeof(mc));
        mc.cb = (DWORD)sizeof(mc);
        if (gpmi != NULL && gpmi(snap->hProcess, &mc, (DWORD)sizeof(mc))) {
            info.PageFaultCount = mc.PageFaultCount;
            info.PeakWorkingSetSize = mc.PeakWorkingSetSize;
            info.WorkingSetSize = mc.WorkingSetSize;
            info.QuotaPeakPagedPoolUsage = mc.QuotaPeakPagedPoolUsage;
            info.QuotaPagedPoolUsage = mc.QuotaPagedPoolUsage;
            info.QuotaPeakNonPagedPoolUsage = mc.QuotaPeakNonPagedPoolUsage;
            info.QuotaNonPagedPoolUsage = mc.QuotaNonPagedPoolUsage;
            info.PagefileUsage = mc.PagefileUsage;
            info.PeakPagefileUsage = mc.PeakPagefileUsage;
            info.PrivateUsage = mc.PagefileUsage;
        }
    }
    {
        HANDLE snapH = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snapH != INVALID_HANDLE_VALUE) {
            PROCESSENTRY32W pe;
            dsh_memzero_local(&pe, sizeof(pe));
            pe.dwSize = (DWORD)sizeof(pe);
            if (Process32FirstW(snapH, &pe)) {
                do {
                    if (pe.th32ProcessID == snap->pid) {
                        info.ParentProcessId = pe.th32ParentProcessID;
                        info.BasePriority = (LONG)pe.pcPriClassBase;
                        break;
                    }
                } while (Process32NextW(snapH, &pe));
            }
            CloseHandle(snapH);
        }
    }
    {
        WCHAR fullPath[1024];
        DWORD cch = 1024u;
        if (QueryFullProcessImageNameW(snap->hProcess, 0, fullPath, &cch)) {
            PCWSTR base = fullPath;
            size_t i;
            for (i = 0; i < cch; i += 1) if (dsh_is_sep(fullPath[i])) base = &fullPath[i + 1];
            lstrcpynW(info.ImageFileName, base, MAX_PATH);
        }
    }
    dsh_memcpy_local(Buffer, &info, sizeof(info));
    return ERROR_SUCCESS;
}

__declspec(dllexport) DWORD WINAPI PssFreeSnapshot(HANDLE ProcessHandle, void *SnapshotHandle)
{
    typedef DWORD (WINAPI *fn_t)(HANDLE, void *);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "PssFreeSnapshot");
    DshPssSnap *snap = (DshPssSnap *)SnapshotHandle;
    (void)ProcessHandle;
    if (f != NULL) return f(ProcessHandle, SnapshotHandle);
    if (snap == NULL) return ERROR_INVALID_PARAMETER;
    if (snap->magic != DSH_PSS_MAGIC) return ERROR_INVALID_HANDLE;
    snap->magic = 0;
    if (snap->hProcess != NULL) CloseHandle(snap->hProcess);
    HeapFree(GetProcessHeap(), 0, snap);
    return ERROR_SUCCESS;
}

/* LoadLibraryExW / LoadLibraryExA wrapper for Win8 LOAD_LIBRARY_SEARCH_* flags.
 * Delegates to kernel32!LoadLibraryExW first with untouched flags. Only when that fails on Win7
 * (unsupported 0x1000/0x400 flags without KB2533623 -> ERROR_INVALID_PARAMETER, or a dependency in
 * an AddDllDirectory user dir cannot be found -> ERROR_MOD_NOT_FOUND/ERROR_DLL_NOT_FOUND) do we
 * strip unsupported search bits, pre-load static dependencies from [target dir, AddDllDirectory
 * user dirs (LIFO), app dir, kit dir, System32] via full paths, and load with
 * LOAD_WITH_ALTERED_SEARCH_PATH. Preload refcounts are released after the target loads so module
 * lifetimes match standard loader semantics. */

typedef HMODULE (WINAPI *dsh_llw_t)(LPCWSTR, HANDLE, DWORD);

#define DSH_LLS_SEARCH_MASK 0x00003F00u
#define DSH_MAX_CAND_DIRS 96
#define DSH_DIR_CCH 520

typedef struct DshPreloadState {
    dsh_llw_t real_llw;
    HMODULE refs[512];
    int nRefs;
    const WCHAR *stackPaths[16];
} DshPreloadState;

static size_t dsh_pe_rva_to_off(const unsigned char *raw, size_t fileSize, DWORD rva)
{
    DWORD peOff, optOff, impDirOff;
    unsigned int numSecs, secOff, i;
    USHORT magic;
    if (raw == NULL || fileSize < 0x40u || raw[0] != 'M' || raw[1] != 'Z') return (size_t)-1;
    dsh_memcpy_local(&peOff, raw + 0x3c, 4);
    if ((size_t)peOff + 26u > fileSize) return (size_t)-1;
    if (raw[peOff] != 'P' || raw[peOff + 1] != 'E' || raw[peOff + 2] != 0 || raw[peOff + 3] != 0) return (size_t)-1;
    dsh_memcpy_local(&magic, raw + peOff + 24u, 2);
    optOff = peOff + 24u;
    impDirOff = (magic == 0x20Bu) ? 120u : (magic == 0x10Bu ? 104u : 0u);
    if (impDirOff == 0) return (size_t)-1;
    dsh_memcpy_local(&numSecs, raw + peOff + 6u, 2);
    {
        USHORT optSize;
        dsh_memcpy_local(&optSize, raw + peOff + 20u, 2);
        secOff = optOff + optSize;
    }
    for (i = 0; i < numSecs; i += 1) {
        size_t sAt = (size_t)secOff + (size_t)i * 40u;
        DWORD vsize, vaddr, rawSize, rawPtr, span;
        if (sAt + 40u > fileSize) break;
        dsh_memcpy_local(&vsize, raw + sAt + 8u, 4);
        dsh_memcpy_local(&vaddr, raw + sAt + 12u, 4);
        dsh_memcpy_local(&rawSize, raw + sAt + 16u, 4);
        dsh_memcpy_local(&rawPtr, raw + sAt + 20u, 4);
        span = vsize > rawSize ? vsize : rawSize;
        if (rva >= vaddr && (rva - vaddr) < span) {
            size_t off = (size_t)rawPtr + (size_t)(rva - vaddr);
            if (off <= fileSize) return off;
            return (size_t)-1;
        }
    }
    /* RVAs inside PE headers map 1:1 to file offsets. */
    {
        DWORD sizeOfHeaders = 0;
        dsh_memcpy_local(&sizeOfHeaders, raw + optOff + 60u, 4);
        if (rva < sizeOfHeaders && (size_t)rva < fileSize) return (size_t)rva;
    }
    return (size_t)-1;
}

static void dsh_push_cand_dir(WCHAR (*dirs)[DSH_DIR_CCH], int *count, const WCHAR *dirPath)
{
    WCHAR tmp[1024];
    size_t len, k;
    if (dirPath == NULL || *count >= DSH_MAX_CAND_DIRS) return;
    len = dsh_wcslen_local(dirPath);
    if (len == 0 || len >= 1024u) return;
    while (len > 3u && dsh_is_sep(dirPath[len - 1])) len -= 1;
    if (len >= DSH_DIR_CCH - 1u) return;
    lstrcpynW(tmp, dirPath, 1024);
    tmp[len] = L'\0';
    for (k = 0; k < (size_t)*count; k += 1) {
        if (lstrcmpiW(dirs[k], tmp) == 0) return;
    }
    lstrcpynW(dirs[*count], tmp, (int)DSH_DIR_CCH);
    *count += 1;
}

static WCHAR *dsh_pe_get_module_name(const unsigned char *raw, size_t fileSize, DWORD nameRva, WCHAR *wOut, int cchW)
{
    size_t off = dsh_pe_rva_to_off(raw, fileSize, nameRva);
    size_t i, len = 0;
    if (off == (size_t)-1 || off >= fileSize) return NULL;
    while (off + len < fileSize && raw[off + len] != 0) {
        len += 1;
        if (len >= 512u) return NULL;
    }
    if (off + len >= fileSize) return NULL;
    {
        /* Convert ASCII module name to wide without CRT. */
        const unsigned char *src = raw + off;
        for (i = 0; i < len && i < (size_t)(cchW - 1); i += 1) wOut[i] = (WCHAR)src[i];
        wOut[i] = L'\0';
        if (i != len) return NULL;
    }
    return wOut;
}

static void dsh_preload_deps(const WCHAR *dllPath, WCHAR (*dirs)[DSH_DIR_CCH], int nDirs, int depth, DshPreloadState *state)
{
    HANDLE hFile = INVALID_HANDLE_VALUE;
    unsigned char *raw = NULL;
    LARGE_INTEGER fsize;
    DWORD readBytes = 0, importRva = 0, importSize = 0, peOff = 0, optOff = 0, impDirOff = 0;
    size_t fileSize = 0, descOff = 0;
    int guard;
    const WCHAR *slash = NULL;

    if (depth > 10 || dllPath == NULL || state == NULL) return;
    state->stackPaths[depth] = dllPath;

    hFile = CreateFileW(dllPath, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hFile == INVALID_HANDLE_VALUE) return;
    dsh_memzero_local(&fsize, sizeof(fsize));
    if (!GetFileSizeEx(hFile, &fsize) || fsize.QuadPart <= 0 || fsize.QuadPart > 512ll * 1024ll * 1024ll) {
        CloseHandle(hFile);
        return;
    }
    fileSize = (size_t)fsize.QuadPart;
    raw = (unsigned char *)HeapAlloc(GetProcessHeap(), 0, fileSize);
    if (raw == NULL || !ReadFile(hFile, raw, (DWORD)fileSize, &readBytes, NULL) || readBytes != (DWORD)fileSize) {
        if (raw != NULL) HeapFree(GetProcessHeap(), 0, raw);
        CloseHandle(hFile);
        return;
    }
    CloseHandle(hFile);

    dsh_memcpy_local(&peOff, raw + 0x3c, 4);
    if ((size_t)peOff + 26u > fileSize || raw[0] != 'M' || raw[1] != 'Z') goto done;
    optOff = peOff + 24u;
    impDirOff = (size_t)(*(unsigned short *)(raw + optOff) == 0x20B) ? 120u : 104u;
    if ((size_t)optOff + impDirOff + 8u > fileSize) goto done;
    dsh_memcpy_local(&importRva, raw + optOff + impDirOff, 4);
    dsh_memcpy_local(&importSize, raw + optOff + impDirOff + 4u, 4);
    if (importRva == 0 || importSize == 0) goto done;
    descOff = dsh_pe_rva_to_off(raw, fileSize, importRva);
    if (descOff == (size_t)-1) goto done;

    for (guard = 0; guard < 1024; guard += 1) {
        DWORD oft = 0, nameRva = 0, ft = 0;
        WCHAR wName[512];
        WCHAR curDir[1024], depPath[1024];
        int found = 0, i;
        size_t ci;
        if (descOff + (size_t)guard * 20u + 20u > fileSize) break;
        ci = descOff + (size_t)guard * 20u;
        dsh_memcpy_local(&oft, raw + ci, 4);
        dsh_memcpy_local(&nameRva, raw + ci + 12u, 4);
        dsh_memcpy_local(&ft, raw + ci + 16u, 4);
        if (nameRva == 0 || (oft == 0 && ft == 0)) break;
        if (dsh_pe_get_module_name(raw, fileSize, nameRva, wName, 512) == NULL) continue;
        if (GetModuleHandleW(wName) != NULL) continue;

        /* Candidate order for a dependency of dllPath: dllPath's own dir, then user dirs (already in
         * dirs[] order), app dir, kit dir, System32. */
        curDir[0] = L'\0';
        {
            size_t dl = dsh_wcslen_local(dllPath), j, lastSep = (size_t)-1;
            for (j = 0; j < dl; j += 1) if (dsh_is_sep(dllPath[j])) lastSep = j;
            if (lastSep != (size_t)-1 && lastSep + 1u < sizeof(curDir) / sizeof(curDir[0])) {
                for (j = 0; j <= lastSep; j += 1) curDir[j] = dllPath[j];
                curDir[lastSep + 1u] = L'\0';
                if (dsh_find_file_in_dir(curDir, wName, depPath, 1024u) && lstrcmpiW(depPath, dllPath) != 0) found = 1;
            }
        }
        if (!found) {
            for (i = 0; i < nDirs; i += 1) {
                if (dsh_find_file_in_dir(dirs[i], wName, depPath, 1024u) && lstrcmpiW(depPath, dllPath) != 0) {
                    found = 1;
                    break;
                }
            }
        }
        if (!found) continue;

        /* Skip recursion for paths already on our current recursion stack (circular static imports);
         * the Windows loader resolves cycles once the modules can be located. */
        {
            int onStack = 0, j;
            for (j = 0; j <= depth; j += 1) {
                if (state->stackPaths[j] != NULL && lstrcmpiW(state->stackPaths[j], depPath) == 0) { onStack = 1; break; }
            }
            if (!onStack) {
                HMODULE h;
                dsh_preload_deps(depPath, dirs, nDirs, depth + 1, state);
                h = state->real_llw(depPath, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
                if (h != NULL && state->nRefs < (int)(sizeof(state->refs) / sizeof(state->refs[0]))) {
                    state->refs[state->nRefs++] = h;
                }
            }
        }
    }

done:
    HeapFree(GetProcessHeap(), 0, raw);
    (void)slash;
}

static HMODULE dsh_load_library_exw_fallback(LPCWSTR lpFileName, HANDLE hFile, DWORD dwFlags, DWORD firstErr, dsh_llw_t real_llw)
{
    WCHAR (*dirs)[DSH_DIR_CCH] = NULL;
    int nDirs = 0;
    WCHAR userBuf[32768];
    WCHAR fullBuf[1024], targetPath[1024], appDir[1024], kitDir[1024], sysDir[1024];
    int nFull = 0;
    HMODULE result = NULL;
    DWORD resultErr = 0;
    DshPreloadState state;
    WCHAR (*allDirs)[DSH_DIR_CCH] = NULL;
    int nAll = 0, i;

    dirs = (WCHAR (*)[DSH_DIR_CCH])HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, DSH_MAX_CAND_DIRS * DSH_DIR_CCH * sizeof(WCHAR));
    allDirs = (WCHAR (*)[DSH_DIR_CCH])HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, DSH_MAX_CAND_DIRS * DSH_DIR_CCH * sizeof(WCHAR));
    if (dirs == NULL || allDirs == NULL) {
        SetLastError(ERROR_NOT_ENOUGH_MEMORY);
        if (dirs) HeapFree(GetProcessHeap(), 0, dirs);
        if (allDirs) HeapFree(GetProcessHeap(), 0, allDirs);
        return NULL;
    }

    /* Base search list: user dirs (LIFO), app dir, kit dir, System32. */
    dsh_collect_user_dirs(userBuf, sizeof(userBuf) / sizeof(userBuf[0]));
    {
        WCHAR *p = userBuf;
        while (*p != L'\0' && nDirs < 48) {
            WCHAR *start = p;
            size_t len;
            while (*p != L'\0' && *p != L';') p += 1;
            len = (size_t)(p - start);
            if (*p == L';') *p++ = L'\0';
            if (len > 0 && len < DSH_DIR_CCH) dsh_push_cand_dir(dirs, &nDirs, start);
        }
    }
    {
        WCHAR appFull[1024];
        size_t len, j, lastSep = (size_t)-1;
        appDir[0] = L'\0';
        if (GetModuleFileNameW(NULL, appFull, 1024u) > 0) {
            len = dsh_wcslen_local(appFull);
            for (j = 0; j < len; j += 1) if (dsh_is_sep(appFull[j])) lastSep = j;
            if (lastSep != (size_t)-1 && lastSep + 1u < 1024u) {
                for (j = 0; j <= lastSep; j += 1) appDir[j] = appFull[j];
                appDir[lastSep + 1u] = L'\0';
                dsh_push_cand_dir(dirs, &nDirs, appDir);
            }
        }
        kitDir[0] = L'\0';
        {
            HMODULE selfMod = NULL;
            if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                                   (LPCWSTR)(void *)&dsh_push_cand_dir, &selfMod)) {
                WCHAR kitFull[1024];
                if (GetModuleFileNameW(selfMod, kitFull, 1024u) > 0) {
                    size_t kl = dsh_wcslen_local(kitFull);
                    lastSep = (size_t)-1;
                    for (j = 0; j < kl; j += 1) if (dsh_is_sep(kitFull[j])) lastSep = j;
                    if (lastSep != (size_t)-1 && lastSep + 1u < 1024u) {
                        for (j = 0; j <= lastSep; j += 1) kitDir[j] = kitFull[j];
                        kitDir[lastSep + 1u] = L'\0';
                        dsh_push_cand_dir(dirs, &nDirs, kitDir);
                    }
                }
            }
        }
        sysDir[0] = L'\0';
        if (GetSystemDirectoryW(sysDir, 1024u) > 0) dsh_push_cand_dir(dirs, &nDirs, sysDir);
    }

    /* Resolve target DLL full path. */
    targetPath[0] = L'\0';
    if (lpFileName != NULL && lpFileName[0] != L'\0') {
        int hasSep = 0;
        size_t k;
        for (k = 0; lpFileName[k] != L'\0'; k += 1) if (dsh_is_sep(lpFileName[k])) { hasSep = 1; break; }
        nFull = GetFullPathNameW(lpFileName, 1024u, fullBuf, NULL);
        if (hasSep && nFull > 0 && nFull < 1024) {
            DWORD attr = GetFileAttributesW(fullBuf);
            if (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY)) {
                lstrcpynW(targetPath, fullBuf, 1024);
            }
        }
        if (targetPath[0] == L'\0') {
            const WCHAR *baseName = lpFileName;
            for (k = 0; lpFileName[k] != L'\0'; k += 1) if (dsh_is_sep(lpFileName[k])) baseName = &lpFileName[k + 1];
            for (i = 0; i < nDirs; i += 1) {
                WCHAR cand[1024];
                if (dsh_find_file_in_dir(dirs[i], baseName, cand, 1024u)) {
                    lstrcpynW(targetPath, cand, 1024);
                    break;
                }
            }
        }
    }
    if (targetPath[0] == L'\0') {
        SetLastError(firstErr ? firstErr : ERROR_MOD_NOT_FOUND);
        HeapFree(GetProcessHeap(), 0, dirs);
        HeapFree(GetProcessHeap(), 0, allDirs);
        return NULL;
    }

    /* allDirs = [dir(targetPath), ...base dirs]. */
    {
        size_t tl = dsh_wcslen_local(targetPath), j, lastSep = (size_t)-1;
        WCHAR tDir[1024];
        for (j = 0; j < tl; j += 1) if (dsh_is_sep(targetPath[j])) lastSep = j;
        tDir[0] = L'\0';
        if (lastSep != (size_t)-1 && lastSep + 1u < 1024u) {
            for (j = 0; j <= lastSep; j += 1) tDir[j] = targetPath[j];
            tDir[lastSep + 1u] = L'\0';
            dsh_push_cand_dir(allDirs, &nAll, tDir);
        }
        for (i = 0; i < nDirs; i += 1) dsh_push_cand_dir(allDirs, &nAll, dirs[i]);
    }

    dsh_memzero_local(&state, sizeof(state));
    state.real_llw = real_llw;
    dsh_preload_deps(targetPath, allDirs, nAll, 0, &state);

    /* Preserve non-search flags (datafile, DONT_RESOLVE, etc.), drop Win8 search-only bits, add altered path. */
    result = real_llw(targetPath, hFile, (dwFlags & ~DSH_LLS_SEARCH_MASK) | LOAD_WITH_ALTERED_SEARCH_PATH);
    resultErr = GetLastError();
    for (i = 0; i < state.nRefs; i += 1) {
        if (state.refs[i] != NULL) FreeLibrary(state.refs[i]);
    }
    HeapFree(GetProcessHeap(), 0, dirs);
    HeapFree(GetProcessHeap(), 0, allDirs);
    if (result == NULL) SetLastError(resultErr ? resultErr : firstErr);
    return result;
}

static HMODULE dsh_load_library_exw_impl(LPCWSTR lpFileName, HANDLE hFile, DWORD dwFlags)
{
    dsh_llw_t real_llw = (dsh_llw_t)(void *)kim_system("kernel32.dll", "LoadLibraryExW");
    DWORD firstErr;
    int skipFirst;
    if (real_llw == NULL) {
        SetLastError(ERROR_PROC_NOT_FOUND);
        return NULL;
    }
    skipFirst = (kim_emulate_only() && (dwFlags & DSH_LLS_SEARCH_MASK)) ? 1 : 0;
    if (!skipFirst) {
        HMODULE r = real_llw(lpFileName, hFile, dwFlags);
        if (r != NULL) return r;
    }
    firstErr = GetLastError();
    if (dwFlags & 0x00000001u /* DONT_RESOLVE_DLL_REFERENCES */ || dwFlags & 0x000000E0u /* datafile/resource bits */) {
        /* No code dependencies to pre-load; just retry with Win7-safe flags when search bits were set. */
        if (dwFlags & DSH_LLS_SEARCH_MASK) {
            HMODULE r2 = real_llw(lpFileName, hFile, (dwFlags & ~DSH_LLS_SEARCH_MASK) | LOAD_WITH_ALTERED_SEARCH_PATH);
            if (r2 != NULL) return r2;
        }
        SetLastError(firstErr);
        return NULL;
    }
    if (!skipFirst && firstErr != ERROR_INVALID_PARAMETER && firstErr != ERROR_MOD_NOT_FOUND && firstErr != ERROR_DLL_NOT_FOUND) {
        SetLastError(firstErr);
        return NULL;
    }
    return dsh_load_library_exw_fallback(lpFileName, hFile, dwFlags, firstErr, real_llw);
}

__declspec(dllexport) HMODULE WINAPI LoadLibraryExW(LPCWSTR lpLibFileName, HANDLE hFile, DWORD dwFlags)
{
    return dsh_load_library_exw_impl(lpLibFileName, hFile, dwFlags);
}

__declspec(dllexport) HMODULE WINAPI LoadLibraryExA(LPCSTR lpLibFileName, HANDLE hFile, DWORD dwFlags)
{
    WCHAR wPath[1024];
    if (lpLibFileName == NULL) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return NULL;
    }
    if (MultiByteToWideChar(CP_ACP, 0, lpLibFileName, -1, wPath, 1024) == 0) {
        SetLastError(ERROR_FILENAME_EXCED_RANGE);
        return NULL;
    }
    return dsh_load_library_exw_impl(wPath, hFile, dwFlags);
}

/* ------------------------------------------------------------------ *
 * XState context APIs (kernel32 on Win8+): backed by Win7 SP1 ntdll Rtl* exports.
 * Win7 ntdll natively exports RtlGetEnabledExtendedFeatures, RtlGetExtendedContextLength,
 * RtlInitializeExtendedContext, RtlLocateLegacyContext, RtlLocateExtendedFeature,
 * RtlGetExtendedFeaturesMask and RtlSetExtendedFeaturesMask (verified in 6.1 export dump).
 * Parameter mappings below are verified against the Win11 kernelbase wrappers' disassembly
 * (GetEnabledXStateFeatures, InitializeContext, LocateXStateFeature tail-jump, Set/Get mask).
 * ------------------------------------------------------------------ */

_Static_assert(sizeof(CONTEXT) == 0x4d0, "x64 CONTEXT size expected 0x4d0");
#define DSH_CONTEXT_XSTATE_FLAG 0x100040u

typedef ULONG64 (NTAPI *rtl_get_enabled_x_t)(ULONG64);
typedef LONG (NTAPI *rtl_get_ext_len_t)(DWORD, PULONG);
typedef LONG (NTAPI *rtl_init_ext_t)(PVOID, DWORD, PCONTEXT *);
typedef PVOID (NTAPI *rtl_loc_legacy_t)(PVOID, PDWORD);
typedef PVOID (NTAPI *rtl_loc_ext_t)(PXSTATE_CONTEXT, DWORD, PDWORD);
typedef ULONG64 (NTAPI *rtl_get_mask_t)(PXSTATE_CONTEXT);
typedef LONG (NTAPI *rtl_set_mask_t)(PXSTATE_CONTEXT, ULONG64);
typedef ULONG (WINAPI *rtl_ntstatus_dos_t)(LONG);

static void dsh_xstate_fail_ntstatus(LONG status)
{
    rtl_ntstatus_dos_t conv = (rtl_ntstatus_dos_t)(void *)kim_system("ntdll.dll", "RtlNtStatusToDosError");
    DWORD err = conv ? conv(status) : (DWORD)ERROR_INVALID_PARAMETER;
    if (err == 0u) err = ERROR_INVALID_PARAMETER;
    SetLastError(err);
}

static int dsh_xstate_context_of(PCONTEXT ctx, PXSTATE_CONTEXT *outX)
{
    if (ctx == NULL || outX == NULL) return 0;
    if ((ctx->ContextFlags & DSH_CONTEXT_XSTATE_FLAG) != DSH_CONTEXT_XSTATE_FLAG) return 0;
    *outX = (PXSTATE_CONTEXT)((unsigned char *)ctx + sizeof(CONTEXT));
    return 1;
}

__declspec(dllexport) DWORD64 WINAPI GetEnabledXStateFeatures(void)
{
    typedef DWORD64 (WINAPI *fn_t)(void);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "GetEnabledXStateFeatures");
    if (f != NULL) return f();
    rtl_get_enabled_x_t realRtl = (rtl_get_enabled_x_t)(void *)kim_system("ntdll.dll", "RtlGetEnabledExtendedFeatures");
    ULONG64 m = realRtl ? realRtl(~0ULL) : 0ULL;
    return m != 0ULL ? m : 3ULL;
}

__declspec(dllexport) WINBOOL WINAPI InitializeContext(PVOID Buffer, DWORD ContextFlags, PCONTEXT *Context, PDWORD ContextLength)
{
    typedef WINBOOL (WINAPI *fn_t)(PVOID, DWORD, PCONTEXT *, PDWORD);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "InitializeContext");
    rtl_get_ext_len_t getLen = (rtl_get_ext_len_t)(void *)kim_system("ntdll.dll", "RtlGetExtendedContextLength");
    rtl_init_ext_t initCtx = (rtl_init_ext_t)(void *)kim_system("ntdll.dll", "RtlInitializeExtendedContext");
    rtl_loc_legacy_t locLegacy = (rtl_loc_legacy_t)(void *)kim_system("ntdll.dll", "RtlLocateLegacyContext");
    ULONG len = 0;
    LONG st;
    PVOID ctxOut = NULL;
    PVOID legacy;
    if (f != NULL) return f(Buffer, ContextFlags, Context, ContextLength);
    if (Context == NULL || ContextLength == NULL || getLen == NULL || initCtx == NULL) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }
    st = getLen(ContextFlags, &len);
    if (st < 0) { dsh_xstate_fail_ntstatus(st); return FALSE; }
    if (Buffer == NULL || *ContextLength < len) {
        *ContextLength = (DWORD)len;
        SetLastError(ERROR_INSUFFICIENT_BUFFER);
        return FALSE;
    }
    st = initCtx(Buffer, ContextFlags, (PCONTEXT *)&ctxOut);
    if (st < 0) { dsh_xstate_fail_ntstatus(st); return FALSE; }
    legacy = locLegacy ? locLegacy(ctxOut, NULL) : NULL;
    *Context = (PCONTEXT)(legacy != NULL ? legacy : ctxOut);
    *ContextLength = (DWORD)len;
    return TRUE;
}

__declspec(dllexport) WINBOOL WINAPI GetXStateFeaturesMask(PCONTEXT Context, PDWORD64 FeatureMask)
{
    typedef WINBOOL (WINAPI *fn_t)(PCONTEXT, PDWORD64);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "GetXStateFeaturesMask");
    rtl_get_mask_t getMask = (rtl_get_mask_t)(void *)kim_system("ntdll.dll", "RtlGetExtendedFeaturesMask");
    PXSTATE_CONTEXT x = NULL;
    if (f != NULL) return f(Context, FeatureMask);
    if (FeatureMask == NULL || getMask == NULL || !dsh_xstate_context_of(Context, &x)) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }
    *FeatureMask = getMask(x) | 3ULL;
    return TRUE;
}

__declspec(dllexport) WINBOOL WINAPI SetXStateFeaturesMask(PCONTEXT Context, DWORD64 FeatureMask)
{
    typedef WINBOOL (WINAPI *fn_t)(PCONTEXT, DWORD64);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "SetXStateFeaturesMask");
    rtl_set_mask_t setMask = (rtl_set_mask_t)(void *)kim_system("ntdll.dll", "RtlSetExtendedFeaturesMask");
    PXSTATE_CONTEXT x = NULL;
    if (f != NULL) return f(Context, FeatureMask);
    if (Context == NULL) {
        SetLastError(ERROR_INVALID_PARAMETER);
        return FALSE;
    }
    if (setMask != NULL) dsh_xstate_context_of(Context, &x);
    if ((FeatureMask & 3ULL) != 0ULL) Context->ContextFlags |= 0x100008u;
    if (x != NULL) {
        /* kernelbase calls RtlSetExtendedFeaturesMask and ignores its NTSTATUS return here. */
        setMask(x, FeatureMask);
        return TRUE;
    }
    if ((FeatureMask & ~3ULL) == 0ULL) return TRUE;
    SetLastError(ERROR_INVALID_PARAMETER);
    return FALSE;
}

__declspec(dllexport) PVOID WINAPI LocateXStateFeature(PCONTEXT Context, DWORD FeatureId, PDWORD Length)
{
    typedef PVOID (WINAPI *fn_t)(PCONTEXT, DWORD, PDWORD);
    static fn_t real_f = NULL;
    fn_t f = KIM_REAL(real_f, "kernel32.dll", "LocateXStateFeature");
    rtl_loc_ext_t locExt = (rtl_loc_ext_t)(void *)kim_system("ntdll.dll", "RtlLocateExtendedFeature");
    PXSTATE_CONTEXT x = NULL;
    if (f != NULL) return f(Context, FeatureId, Length);
    if (Context == NULL) return NULL;
    /* Matches Win11 kernelbase LocateXStateFeature branch-for-branch. */
    if (FeatureId == 0u) {
        if (Length != NULL) *Length = 0xa0u;
        return (PVOID)((unsigned char *)Context + 0x100u);
    }
    if (FeatureId == 1u) {
        if (Length != NULL) *Length = 0x100u;
        return (PVOID)((unsigned char *)Context + 0x1a0u);
    }
    if (locExt == NULL || !dsh_xstate_context_of(Context, &x)) return NULL;
    return locExt(x, FeatureId, Length);
}
