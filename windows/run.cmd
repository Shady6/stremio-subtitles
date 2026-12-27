@echo off
cd /d "%~dp0"
"%~dp0node.exe" --env-file-if-exists=.env server.mjs > log.txt 2>&1
