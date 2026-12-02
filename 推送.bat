@echo off
cd /d "%~dp0"
echo ==========================================
echo   Step 1/3  Push site files to GitHub
echo ==========================================
echo.
echo Target: https://github.com/vantias2k/VK
echo.
echo A GitHub sign-in window may pop up.
echo Sign in as vantias2k and allow access, then wait.
echo.
git push -u origin main --force
echo.
echo ------------------------------------------
if errorlevel 1 (
  echo  [X] Push failed. Check the messages above.
) else (
  echo  [OK] Pushed. Now do:
  echo       1^) Rename repo to Katirio  ^(Settings - Repository name^)
  echo       2^) Settings - Pages - Source: Deploy from a branch
  echo          Branch: main   Folder: / ^(root^)   - Save
  echo       3) Wait ~1 min, open https://vantias2k.github.io/Katirio/
)
echo ------------------------------------------
pause
