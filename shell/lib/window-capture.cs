// window-capture.cs —— 按窗口抓图（R11 批 F 锁屏批：winShot 工具的截屏核）。
// 为什么有这文件：锁屏下 CopyFromScreen 不可用（系统停止向交互桌面合成画面——整屏抓
// 拿到黑/停帧）；PrintWindow 让**窗口自己**渲染到内存 DC（PW_RENDERFULLCONTENT 含 GPU
// 合成内容，Win 8.1+）——部分应用锁屏下可用。GPU 全自绘的应用（Chrome 系）可能黑/旧帧
// ——回执给人话指引退回 winRead 文字眼（UIA 控件树，锁屏稳定可用）。
// 同 screen-capture.cs 的 AMSI 教训：C# 源文件运行时编译（Add-Type -Path），不过脚本扫描。
//
// 用法（PS 侧）：Add-Type -Path <本文件> -ReferencedAssemblies System.Drawing
//              [WindowCapture]::Shot(<hwnd>, '<png 绝对路径>')
// 返回 "OK"；PNG（无损——文字小字读得清）。
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class WindowCapture
{
    [DllImport("user32.dll")]
    private static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    public static string Shot(IntPtr hwnd, string path)
    {
        if (hwnd == IntPtr.Zero) return "ERR:no-hwnd";
        RECT r;
        if (!GetWindowRect(hwnd, out r)) return "ERR:GetWindowRect";
        int w = r.Right - r.Left;
        int h = r.Bottom - r.Top;
        if (w <= 0 || h <= 0) return "ERR:bad-size";
        using (var bmp = new Bitmap(w, h))
        using (var g = Graphics.FromImage(bmp))
        {
            var hdc = g.GetHdc();
            try
            {
                // PW_RENDERFULLCONTENT = 2 —— 含 DirectX/GPU 合成的内容（Win 8.1+）
                if (!PrintWindow(hwnd, hdc, 2)) return "ERR:PrintWindow";
            }
            finally { g.ReleaseHdc(hdc); }
            bmp.Save(path, ImageFormat.Png);
        }
        return "OK";
    }
}
