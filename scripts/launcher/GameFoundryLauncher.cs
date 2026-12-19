using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class GameFoundryLauncher
{
    [STAThread]
    private static int Main()
    {
        try
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            string projectDir = Path.Combine(baseDir, "game-foundry");
            if (!Directory.Exists(projectDir))
            {
                projectDir = baseDir;
            }

            string launcherScript = Path.Combine(projectDir, "scripts", "windows-launcher.ps1");
            if (!File.Exists(launcherScript))
            {
                MessageBox.Show(
                    "Game Foundry launcher script was not found: " + launcherScript,
                    "Game Foundry",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return 1;
            }

            string powershell = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.System),
                @"WindowsPowerShell\v1.0\powershell.exe"
            );
            ProcessStartInfo start = new ProcessStartInfo();
            start.FileName = powershell;
            start.Arguments =
                "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" +
                launcherScript +
                "\" -AutoExitWithBrowser";
            start.WorkingDirectory = projectDir;
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(start);
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(
                "Game Foundry failed to start: " + error.Message,
                "Game Foundry",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return 1;
        }
    }
}
