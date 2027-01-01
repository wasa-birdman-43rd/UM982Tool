"""一時的な調査．secret を，条件を変えて動かす．"""
import os, subprocess, sys
trace, *names = sys.argv[1:]
if trace == '1':
    os.environ['UM_TRACE'] = '1'
subprocess.run([sys.executable, 'test/windows/run.py', 'dist/UM-center.exe', *names])
