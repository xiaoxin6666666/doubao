/**
 * 单文件版自动更新的「兜底替换脚本」（VBScript）。
 *
 * 什么时候用它：主方案是 PowerShell，但有些机器被组策略禁掉了，那时靠这个。
 *
 * 为什么写得这么笨（固定等 6 秒、没有循环、没有 WMI、不支持 zip）：
 *   试过用 WMI 轮询进程 + For 循环 + 函数包装，结果脚本在中途就静默停了
 *   （cscript 还报 exit 0），排查成本远高于收益。更新包就是个 exe，
 *   应用退出只要几百毫秒，等 6 秒足够；zip 交给主方案处理。
 *
 * ⚠ 整个脚本必须**纯 ASCII**：文件按 ascii 落盘，里面只要有中文就会变成 `?`，
 *   轻则日志乱码，重则截断字符串让脚本跑一半就停（实测踩过）。
 *   路径全部通过参数传进来（CreateProcess 传 Unicode，不会乱码）。
 */
'use strict';

/** 参数：0=源文件 1=目标 exe 2=日志文件 */
function buildSimpleFallbackVbs() {
  return [
    'Option Explicit',
    'Dim src, dst, logFile, fso, sh, f',
    'src = WScript.Arguments(0)',
    'dst = WScript.Arguments(1)',
    'logFile = WScript.Arguments(2)',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set sh = CreateObject("WScript.Shell")',
    'Set f = fso.OpenTextFile(logFile, 8, True)',
    'f.WriteLine "start"',
    'f.Close',
    "' 等应用退干净（它退出只要几百毫秒，等久点没关系）",
    'WScript.Sleep 6000',
    'Set f = fso.OpenTextFile(logFile, 8, True)',
    'f.WriteLine "awake, copying"',
    'f.Close',
    'On Error Resume Next',
    'fso.CopyFile src, dst, True',
    'If Err.Number <> 0 Then',
    '  Set f = fso.OpenTextFile(logFile, 8, True)',
    '  f.WriteLine "copy failed: " & Err.Description',
    '  f.Close',
    '  WScript.Quit 1',
    'End If',
    'Set f = fso.OpenTextFile(logFile, 8, True)',
    'f.WriteLine "copy ok"',
    'f.Close',
    'sh.Run """" & dst & """", 1, False',
    'WScript.Sleep 1500',
    'fso.DeleteFile src, True',
    ''
  ].join('\r\n');
}

module.exports = { buildSimpleFallbackVbs };
