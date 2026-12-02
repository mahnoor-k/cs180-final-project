@echo off
if exist C:\Python312\python.exe (
  C:\Python312\python.exe "%~dp0serve.py"
) else (
  py -3 "%~dp0serve.py"
)
