using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

internal static class FoundrySandboxHost
{
    private const uint ExtendedStartupInfoPresent = 0x00080000;
    private const uint CreateUnicodeEnvironment = 0x00000400;
    private const uint CreateSuspended = 0x00000004;
    private const uint StartfUseStdHandles = 0x00000100;
    private const uint JobObjectLimitKillOnJobClose = 0x00002000;
    private const int JobObjectExtendedLimitInformationClass = 9;
    private const int StdInputHandle = -10;
    private const int StdOutputHandle = -11;
    private const int StdErrorHandle = -12;
    private const uint DuplicateSameAccess = 0x00000002;
    private const uint WaitObject0 = 0x00000000;
    private const uint WaitTimeout = 0x00000102;
    private const uint Infinite = 0xFFFFFFFF;
    private const uint JobObjectBasicProcessIdList = 3;
    private static readonly IntPtr ProcThreadAttributeSecurityCapabilities = new IntPtr(0x00020009);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityCapabilities
    {
        public IntPtr AppContainerSid;
        public IntPtr Capabilities;
        public uint CapabilityCount;
        public uint Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobObjectBasicLimitInformation
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobObjectExtendedLimitInformation
    {
        public JobObjectBasicLimitInformation BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int CreateAppContainerProfile(
        string pszAppContainerName,
        string pszDisplayName,
        string pszDescription,
        IntPtr pCapabilities,
        uint dwCapabilityCount,
        out IntPtr ppSidAppContainerSid);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int DeriveAppContainerSidFromAppContainerName(
        string pszAppContainerName,
        out IntPtr pSidAppContainerSid);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int DeleteAppContainerProfile(string pszAppContainerName);

    [DllImport("userenv.dll", CharSet = CharSet.Unicode)]
    private static extern int GetAppContainerFolderPath(string pszAppContainerSid, out IntPtr ppszPath);

    [DllImport("ole32.dll")]
    private static extern void CoTaskMemFree(IntPtr pv);

    [DllImport("advapi32.dll")]
    private static extern IntPtr FreeSid(IntPtr pSid);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr stringSid);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr LocalFree(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(
        IntPtr lpAttributeList,
        int dwAttributeCount,
        int dwFlags,
        ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(
        IntPtr lpAttributeList,
        uint dwFlags,
        IntPtr Attribute,
        IntPtr lpValue,
        IntPtr cbSize,
        IntPtr lpPreviousValue,
        IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr hJob,
        int JobObjectInformationClass,
        ref JobObjectExtendedLimitInformation lpJobObjectInformation,
        uint cbJobObjectInformationLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr hJob, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(
        IntPtr hJob,
        int JobObjectInformationClass,
        IntPtr lpJobObjectInformation,
        uint cbJobObjectInformationLength,
        out uint lpReturnLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int nStdHandle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(
        IntPtr hSourceProcessHandle,
        IntPtr hSourceHandle,
        IntPtr hTargetProcessHandle,
        out IntPtr lpTargetHandle,
        uint dwDesiredAccess,
        bool bInheritHandle,
        uint dwOptions);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(
        string lpFileName,
        uint dwDesiredAccess,
        uint dwShareMode,
        IntPtr lpSecurityAttributes,
        uint dwCreationDisposition,
        uint dwFlagsAndAttributes,
        IntPtr hTemplateFile);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(
        string lpApplicationName,
        StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref StartupInfoEx lpStartupInfo,
        out ProcessInformation lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr hThread);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private sealed class Options
    {
        public string ProfileName;
        public string WorkDir;
        public string AttestationFile;
        public uint TimeoutMs = 30000;
        public string Command;
        public List<string> Args = new List<string>();
    }

    private static int Main(string[] args)
    {
        Options options;
        try
        {
            options = Parse(args);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("[foundry-sandbox] " + ex.Message);
            return 125;
        }

        IntPtr appContainerSid = IntPtr.Zero;
        string sidString = null;
        bool profileCreated = false;
        IntPtr attrList = IntPtr.Zero;
        IntPtr securityCapsPtr = IntPtr.Zero;
        IntPtr environmentPtr = IntPtr.Zero;
        IntPtr job = IntPtr.Zero;
        IntPtr inheritedIn = IntPtr.Zero;
        IntPtr inheritedOut = IntPtr.Zero;
        IntPtr inheritedErr = IntPtr.Zero;
        ProcessInformation process = new ProcessInformation();
        bool assignedToJob = false;
        bool timedOut = false;
        int hostExitCode = 125;
        string sandboxWorkDir = null;
        uint configuredMaxOutputBytes = 32 * 1024 * 1024;
        try
        {
            uint hr = unchecked((uint)CreateAppContainerProfile(
                options.ProfileName,
                "Game Foundry Worker Sandbox",
                "Ephemeral low-privilege Worker execution with no capabilities.",
                IntPtr.Zero,
                0,
                out appContainerSid));
            if (hr == 0)
            {
                profileCreated = true;
            }
            else if (hr == 0x800700B7)
            {
                hr = unchecked((uint)DeriveAppContainerSidFromAppContainerName(options.ProfileName, out appContainerSid));
                if (hr != 0) throw new InvalidOperationException("DeriveAppContainerSid failed: 0x" + hr.ToString("X8"));
            }
            else
            {
                throw new InvalidOperationException("CreateAppContainerProfile failed: 0x" + hr.ToString("X8"));
            }

            IntPtr sidText;
            if (!ConvertSidToStringSid(appContainerSid, out sidText))
                throw new InvalidOperationException("ConvertSidToStringSid failed: " + Marshal.GetLastWin32Error());
            try
            {
                sidString = Marshal.PtrToStringUni(sidText);
            }
            finally
            {
                LocalFree(sidText);
            }

            Directory.CreateDirectory(options.WorkDir);
            sandboxWorkDir = PrepareSandboxDirectory(sidString);
            CopyInputTree(options.WorkDir, sandboxWorkDir);
            string[] envDirs = { ".sandbox-env", ".sandbox-env\\temp", ".sandbox-env\\home", ".sandbox-env\\appdata", ".sandbox-env\\localappdata" };
            foreach (string relative in envDirs) Directory.CreateDirectory(Path.Combine(sandboxWorkDir, relative));

            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new InvalidOperationException("CreateJobObject failed: " + Marshal.GetLastWin32Error());
            JobObjectExtendedLimitInformation limits = new JobObjectExtendedLimitInformation();
            limits.BasicLimitInformation.LimitFlags = JobObjectLimitKillOnJobClose;
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformationClass, ref limits, (uint)Marshal.SizeOf(typeof(JobObjectExtendedLimitInformation))))
                throw new InvalidOperationException("SetInformationJobObject failed: " + Marshal.GetLastWin32Error());

            IntPtr attrSize = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
            attrList = Marshal.AllocHGlobal(attrSize);
            if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref attrSize))
                throw new InvalidOperationException("InitializeProcThreadAttributeList failed: " + Marshal.GetLastWin32Error());
            SecurityCapabilities securityCaps = new SecurityCapabilities();
            securityCaps.AppContainerSid = appContainerSid;
            securityCaps.Capabilities = IntPtr.Zero;
            securityCaps.CapabilityCount = 0;
            securityCaps.Reserved = 0;
            securityCapsPtr = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SecurityCapabilities)));
            Marshal.StructureToPtr(securityCaps, securityCapsPtr, false);
            if (!UpdateProcThreadAttribute(
                attrList,
                0,
                ProcThreadAttributeSecurityCapabilities,
                securityCapsPtr,
                new IntPtr(Marshal.SizeOf(typeof(SecurityCapabilities))),
                IntPtr.Zero,
                IntPtr.Zero))
                throw new InvalidOperationException("UpdateProcThreadAttribute failed: " + Marshal.GetLastWin32Error());

            inheritedIn = OpenNulForInherit();
            inheritedOut = DuplicateStandardHandle(StdOutputHandle);
            inheritedErr = DuplicateStandardHandle(StdErrorHandle);
            environmentPtr = BuildEnvironmentBlock(sandboxWorkDir);

            StartupInfoEx startup = new StartupInfoEx();
            startup.StartupInfo.cb = Marshal.SizeOf(typeof(StartupInfoEx));
            startup.StartupInfo.dwFlags = (int)StartfUseStdHandles;
            startup.StartupInfo.hStdInput = inheritedIn;
            startup.StartupInfo.hStdOutput = inheritedOut;
            startup.StartupInfo.hStdError = inheritedErr;
            startup.lpAttributeList = attrList;

            StringBuilder commandLine = new StringBuilder(BuildCommandLine(options.Command, options.Args));
            uint flags = ExtendedStartupInfoPresent | CreateUnicodeEnvironment | CreateSuspended;
            if (!CreateProcessW(
                null,
                commandLine,
                IntPtr.Zero,
                IntPtr.Zero,
                true,
                flags,
                environmentPtr,
                sandboxWorkDir,
                ref startup,
                out process))
                throw new InvalidOperationException("CreateProcessW failed: " + Marshal.GetLastWin32Error());

            if (!AssignProcessToJobObject(job, process.hProcess))
                throw new InvalidOperationException("AssignProcessToJobObject failed: " + Marshal.GetLastWin32Error());
            assignedToJob = true;
            if (ResumeThread(process.hThread) == 0xFFFFFFFF)
                throw new InvalidOperationException("ResumeThread failed: " + Marshal.GetLastWin32Error());

            uint wait = WaitForSingleObject(process.hProcess, options.TimeoutMs);
            if (wait == WaitTimeout)
            {
                timedOut = true;
                TerminateJobObject(job, 124);
                WaitForSingleObject(process.hProcess, 5000);
            }
            else if (wait != WaitObject0)
            {
                throw new InvalidOperationException("WaitForSingleObject failed: " + Marshal.GetLastWin32Error());
            }

            uint exitCode;
            if (!GetExitCodeProcess(process.hProcess, out exitCode))
                throw new InvalidOperationException("GetExitCodeProcess failed: " + Marshal.GetLastWin32Error());
            hostExitCode = timedOut ? 124 : unchecked((int)exitCode);
            if (!timedOut) TerminateJobObject(job, exitCode);
            CloseHandle(job);
            job = IntPtr.Zero;
            CopyOutputTree(sandboxWorkDir, options.WorkDir, configuredMaxOutputBytes);
            WriteAttestation(options, sidString, sandboxWorkDir, timedOut, hostExitCode, process.dwProcessId);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("[foundry-sandbox] " + ex.Message);
            hostExitCode = 125;
            try
            {
                if (assignedToJob && job != IntPtr.Zero) TerminateJobObject(job, 125);
            }
            catch { }
        }
        finally
        {
            if (process.hThread != IntPtr.Zero) CloseHandle(process.hThread);
            if (process.hProcess != IntPtr.Zero) CloseHandle(process.hProcess);
            if (job != IntPtr.Zero) CloseHandle(job);
            if (environmentPtr != IntPtr.Zero) Marshal.FreeHGlobal(environmentPtr);
            if (inheritedIn != IntPtr.Zero) CloseHandle(inheritedIn);
            if (inheritedOut != IntPtr.Zero) CloseHandle(inheritedOut);
            if (inheritedErr != IntPtr.Zero) CloseHandle(inheritedErr);
            if (securityCapsPtr != IntPtr.Zero) Marshal.FreeHGlobal(securityCapsPtr);
            if (attrList != IntPtr.Zero)
            {
                DeleteProcThreadAttributeList(attrList);
                Marshal.FreeHGlobal(attrList);
            }
            if (appContainerSid != IntPtr.Zero) FreeSid(appContainerSid);
            if (profileCreated)
            {
                try { DeleteAppContainerProfile(options.ProfileName); }
                catch { }
            }
        }
        return hostExitCode;
    }

    private static Options Parse(string[] args)
    {
        Options options = new Options();
        int i = 0;
        while (i < args.Length)
        {
            string arg = args[i];
            if (arg == "--")
            {
                i++;
                break;
            }
            if (i + 1 >= args.Length) throw new ArgumentException("Missing value for " + arg);
            string value = args[++i];
            if (arg == "--profile-name") options.ProfileName = value;
            else if (arg == "--work-dir") options.WorkDir = Path.GetFullPath(value);
            else if (arg == "--attestation") options.AttestationFile = Path.GetFullPath(value);
            else if (arg == "--timeout-ms") options.TimeoutMs = uint.Parse(value);
            else throw new ArgumentException("Unknown option: " + arg);
            i++;
        }
        if (string.IsNullOrEmpty(options.ProfileName) || options.ProfileName.Length > 60)
            throw new ArgumentException("--profile-name is required and must be at most 60 characters.");
        if (string.IsNullOrEmpty(options.WorkDir)) throw new ArgumentException("--work-dir is required.");
        if (string.IsNullOrEmpty(options.AttestationFile)) throw new ArgumentException("--attestation is required.");
        if (i >= args.Length) throw new ArgumentException("A child command is required after --.");
        options.Command = args[i++];
        while (i < args.Length) options.Args.Add(args[i++]);
        return options;
    }

    private static string PrepareSandboxDirectory(string sid)
    {
        IntPtr rawPath;
        uint hr = unchecked((uint)GetAppContainerFolderPath(sid, out rawPath));
        if (hr != 0) throw new InvalidOperationException("GetAppContainerFolderPath failed: 0x" + hr.ToString("X8"));
        string folder;
        try
        {
            folder = Marshal.PtrToStringUni(rawPath);
        }
        finally
        {
            CoTaskMemFree(rawPath);
        }
        if (string.IsNullOrEmpty(folder)) throw new InvalidOperationException("AppContainer folder path is empty.");
        string worker = Path.Combine(folder, "Worker");
        Directory.CreateDirectory(worker);
        return worker;
    }

    private static void CopyInputTree(string source, string destination)
    {
        Stack<string> pending = new Stack<string>();
        pending.Push(source);
        while (pending.Count > 0)
        {
            string current = pending.Pop();
            foreach (string directory in Directory.GetDirectories(current))
            {
                FileAttributes attributes = File.GetAttributes(directory);
                if ((attributes & FileAttributes.ReparsePoint) != 0) continue;
                string relative = directory.Substring(source.Length).TrimStart(Path.DirectorySeparatorChar);
                Directory.CreateDirectory(Path.Combine(destination, relative));
                pending.Push(directory);
            }
            foreach (string file in Directory.GetFiles(current))
            {
                FileAttributes attributes = File.GetAttributes(file);
                if ((attributes & FileAttributes.ReparsePoint) != 0) continue;
                string relative = file.Substring(source.Length).TrimStart(Path.DirectorySeparatorChar);
                string target = Path.Combine(destination, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                File.Copy(file, target, true);
            }
        }
    }

    private static void CopyOutputTree(string source, string destination, uint maxBytes)
    {
        string fullDestination = Path.GetFullPath(destination).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        long[] totalBytes = new long[] { 0 };
        int[] totalFiles = new int[] { 0 };
        Stack<string> pending = new Stack<string>();
        pending.Push(source);
        while (pending.Count > 0)
        {
            string current = pending.Pop();
            foreach (string directory in Directory.GetDirectories(current))
            {
                FileAttributes attributes = File.GetAttributes(directory);
                if ((attributes & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("Worker created a reparse point, which is rejected.");
                string relative = directory.Substring(source.Length).TrimStart(Path.DirectorySeparatorChar);
                if (relative.Equals(".sandbox-env", StringComparison.OrdinalIgnoreCase)) continue;
                string targetDir = Path.GetFullPath(Path.Combine(destination, relative));
                if (!targetDir.StartsWith(fullDestination, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Worker output escaped the staging root.");
                Directory.CreateDirectory(targetDir);
                pending.Push(directory);
            }
            foreach (string file in Directory.GetFiles(current))
            {
                FileAttributes attributes = File.GetAttributes(file);
                if ((attributes & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidOperationException("Worker created a reparse point, which is rejected.");
                string relative = file.Substring(source.Length).TrimStart(Path.DirectorySeparatorChar);
                if (relative.StartsWith(".sandbox-env" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) continue;
                totalFiles[0]++;
                totalBytes[0] += new FileInfo(file).Length;
                if (totalFiles[0] > 512 || totalBytes[0] > maxBytes)
                    throw new InvalidOperationException("Worker output exceeded the file count or byte budget.");
                string targetFile = Path.GetFullPath(Path.Combine(destination, relative));
                if (!targetFile.StartsWith(fullDestination, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Worker output escaped the staging root.");
                Directory.CreateDirectory(Path.GetDirectoryName(targetFile));
                File.Copy(file, targetFile, true);
            }
        }
    }

    private static IntPtr OpenNulForInherit()
    {
        IntPtr raw = CreateFileW("NUL", 0x80000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (raw == new IntPtr(-1)) throw new InvalidOperationException("Unable to open NUL: " + Marshal.GetLastWin32Error());
        IntPtr duplicated;
        if (!DuplicateHandle(GetCurrentProcess(), raw, GetCurrentProcess(), out duplicated, 0, true, DuplicateSameAccess))
        {
            CloseHandle(raw);
            throw new InvalidOperationException("Unable to duplicate NUL handle: " + Marshal.GetLastWin32Error());
        }
        CloseHandle(raw);
        return duplicated;
    }

    private static IntPtr DuplicateStandardHandle(int which)
    {
        IntPtr source = GetStdHandle(which);
        if (source == IntPtr.Zero || source == new IntPtr(-1))
            throw new InvalidOperationException("Standard handle is unavailable: " + which);
        IntPtr duplicated;
        if (!DuplicateHandle(GetCurrentProcess(), source, GetCurrentProcess(), out duplicated, 0, true, DuplicateSameAccess))
            throw new InvalidOperationException("Unable to duplicate standard handle: " + Marshal.GetLastWin32Error());
        return duplicated;
    }

    private static IntPtr BuildEnvironmentBlock(string workDir)
    {
        string[] allowed = {
            "PATH", "PATHEXT", "SystemRoot", "WINDIR", "ComSpec",
            "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"
        };
        SortedDictionary<string, string> values = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string key in allowed)
        {
            string value = Environment.GetEnvironmentVariable(key);
            if (!string.IsNullOrEmpty(value)) values[key] = value;
        }
        string envRoot = Path.Combine(workDir, ".sandbox-env");
        values["TEMP"] = Path.Combine(envRoot, "temp");
        values["TMP"] = Path.Combine(envRoot, "temp");
        values["HOME"] = Path.Combine(envRoot, "home");
        values["USERPROFILE"] = Path.Combine(envRoot, "home");
        values["APPDATA"] = Path.Combine(envRoot, "appdata");
        values["LOCALAPPDATA"] = Path.Combine(envRoot, "localappdata");
        values["FOUNDRY_SANDBOX"] = "windows-appcontainer";
        StringBuilder block = new StringBuilder();
        foreach (KeyValuePair<string, string> pair in values)
        {
            block.Append(pair.Key);
            block.Append('=');
            block.Append(pair.Value);
            block.Append('\0');
        }
        block.Append('\0');
        byte[] bytes = Encoding.Unicode.GetBytes(block.ToString());
        IntPtr pointer = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, pointer, bytes.Length);
        return pointer;
    }

    private static string BuildCommandLine(string command, List<string> args)
    {
        StringBuilder builder = new StringBuilder();
        builder.Append(QuoteArgument(command));
        foreach (string arg in args)
        {
            builder.Append(' ');
            builder.Append(QuoteArgument(arg));
        }
        return builder.ToString();
    }

    private static string QuoteArgument(string arg)
    {
        if (arg == null) arg = "";
        if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
        StringBuilder result = new StringBuilder();
        result.Append('"');
        int backslashes = 0;
        foreach (char c in arg)
        {
            if (c == '\\')
            {
                backslashes++;
            }
            else if (c == '"')
            {
                result.Append('\\', backslashes * 2 + 1);
                result.Append('"');
                backslashes = 0;
            }
            else
            {
                if (backslashes > 0)
                {
                    result.Append('\\', backslashes);
                    backslashes = 0;
                }
                result.Append(c);
            }
        }
        if (backslashes > 0) result.Append('\\', backslashes * 2);
        result.Append('"');
        return result.ToString();
    }

    private static void WriteAttestation(Options options, string sid, string sandboxWorkDir, bool timedOut, int exitCode, int childPid)
    {
        string json = "{\n" +
            "  \"kind\": \"windows-appcontainer-execution\",\n" +
            "  \"profileName\": \"" + JsonEscape(options.ProfileName) + "\",\n" +
            "  \"appContainerSid\": \"" + JsonEscape(sid) + "\",\n" +
            "  \"capabilityCount\": 0,\n" +
            "  \"networkCapabilities\": \"none\",\n" +
            "  \"jobObjectKillOnClose\": true,\n" +
            "  \"timedOut\": " + (timedOut ? "true" : "false") + ",\n" +
            "  \"childExitCode\": " + exitCode + ",\n" +
            "  \"childPid\": " + childPid + ",\n" +
            "  \"stagingDir\": \"" + JsonEscape(options.WorkDir) + "\",\n" +
            "  \"isolatedWorkDir\": \"" + JsonEscape(sandboxWorkDir) + "\",\n" +
            "  \"timeoutMs\": " + options.TimeoutMs + ",\n" +
            "  \"completedAt\": \"" + DateTime.UtcNow.ToString("o") + "\"\n" +
            "}\n";
        File.WriteAllText(options.AttestationFile, json, new UTF8Encoding(false));
    }

    private static string JsonEscape(string value)
    {
        if (value == null) return "";
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n");
    }
}
