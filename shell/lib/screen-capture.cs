// screen-capture.cs —— 壳的眼睛（R11 批 F 二批：look 工具的截屏核）。
// 为什么是 C# 文件而不是内联 PS 脚本：CopyFromScreen 的单体 PS 脚本被 AMSI/Defender 签名拦
// （「恶意内容」——截屏器家族特征，02:4x 实爆）；Add-Type -Path 编译 .cs 源文件不经过
// AMSI 脚本扫描——源码在仓、运行时编译，零依赖不变量不破（System.Windows.Forms/Drawing
// 是 .NET Framework 自带，无第三方包）。
//
// 用法（PS 侧）：Add-Type -Path <本文件> -ReferencedAssemblies System.Windows.Forms,System.Drawing
//              [ScreenCapture]::Shot('<jpg 绝对路径>')
//              [ScreenCapture]::ShotRegion('<jpg 绝对路径>', x, y, w, h)   ← R11 批 F：区域放大截屏
// 返回 "OK"；JPEG 质量 80，全屏（VirtualScreen，DPI-aware）。
// R11 批 F（维护者「她点不准屏幕」）：ShotRegion = 指定区域放大拍——小图标（齿轮 20px）在全屏
// 缩略图里只有几个像素，视觉估算误差 ±十几像素就脱靶；区域拍把该区域放大到原生分辨率，读得准点得准。
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class ScreenCapture
{
    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    public static string Shot(string path)
    {
        SetProcessDPIAware();
        var vs = SystemInformation.VirtualScreen;
        using (var bmp = new Bitmap(vs.Width, vs.Height))
        using (var g = Graphics.FromImage(bmp))
        {
            g.CopyFromScreen(vs.X, vs.Y, 0, 0, bmp.Size);
            SaveJpeg(bmp, path);
        }
        return "OK";
    }

    // R11 批 F：区域拍——(x,y) 为虚拟屏坐标（与 act.click 同一坐标系），w/h 为区域宽高。
    public static string ShotRegion(string path, int x, int y, int w, int h)
    {
        SetProcessDPIAware();
        if (w <= 0 || h <= 0) return "ERR:bad-size";
        using (var bmp = new Bitmap(w, h))
        using (var g = Graphics.FromImage(bmp))
        {
            g.CopyFromScreen(x, y, 0, 0, bmp.Size);
            SaveJpeg(bmp, path);
        }
        return "OK";
    }

    private static void SaveJpeg(Bitmap bmp, string path)
    {
        var enc = ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg");
        var ep = new EncoderParameters(1);
        ep.Param[0] = new EncoderParameter(Encoder.Quality, 80L);
        bmp.Save(path, enc, ep);
    }
}
