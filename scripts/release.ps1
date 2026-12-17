#requires -Version 7.3
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Version,
    [switch]$DryRun,
    [string]$NotesFile
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandArgumentPassing = 'Standard'
$repo = 'nickcox/bb-plugin-delegate'
$package = 'bb-plugin-delegate'
$tag = "v$Version"
$branch = "release/$tag"
$title = "Delegate $tag"
$files = 'package.json', 'package-lock.json', 'README.md'

function Run($tool) {
    & $tool @args
    if ($LASTEXITCODE -ne 0) { throw "$tool $($args[0]) failed ($LASTEXITCODE)." }
}

function Assert-Checkout($expectedBranch, $sha) {
    if ((Run git branch --show-current) -cne $expectedBranch -or
        (Run git rev-parse HEAD) -cne $sha -or (Run git rev-parse refs/heads/main) -cne $base -or
        (Run git --no-optional-locks status --short --untracked-files=all)) {
        throw "Expected a clean $expectedBranch at $sha and main at $base. Check git status."
    }
}

function Get-Remote {
    $url = (Run git remote get-url --all origin) -join "`n"
    if ($url -cnotin @("https://github.com/$repo.git", "git@github.com:$repo.git") -or
        ((Run git remote get-url --push --all origin) -join "`n") -cne $url -or
        (Run git config --bool --default false remote.origin.mirror) -ne 'false') {
        throw "Expected one matching fetch and push URL for $repo on origin, without mirroring."
    }
    $login = Run gh api --hostname github.com user --jq .login
    $project = Run gh api --hostname github.com "repos/$repo" | ConvertFrom-Json
    if (!$login -or $project.full_name -cne $repo) { throw 'Check GitHub authentication and repository.' }
    if ($project.permissions.push -isnot [bool] -or !$project.permissions.push) {
        throw "GitHub did not report push permission for $login on $repo."
    }
    if ((Run git tag --list $tag) -or (Run git ls-remote --tags origin "refs/tags/$tag")) {
        throw "$tag already exists. Never move a release tag."
    }
    $line = Run git ls-remote --exit-code origin refs/heads/main
    if ($line -cnotmatch '^([0-9a-f]{40})\trefs/heads/main$') { throw 'Cannot identify remote main.' }
    $remote = $Matches[1]
    Run git merge-base --is-ancestor $remote $base
    return @{
        Main = $remote
        Summary = "github.com/$repo | gh: $login | origin: $url | remote main: $remote"
    }
}

function Assert-Pushed {
    $refs = Run git ls-remote origin refs/heads/main "refs/tags/$tag"
    if ($refs -cnotcontains "$sha`trefs/heads/main" -or $refs -cnotcontains "$sha`trefs/tags/$tag") {
        throw 'Remote main or tag does not match the reviewed commit.'
    }
}

# Match only the current root fields. Do not reformat JSON or change dependency versions.
function Replace-Once($text, $pattern, $replacement) {
    if ([regex]::Matches($text, $pattern).Count -ne 1) { throw "Unexpected metadata: $pattern" }
    [regex]::Replace($text, $pattern, $replacement)
}

$stable = '\A(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z'
if ($Version -notmatch $stable) { throw 'Use a stable X.Y.Z version.' }
if ((Run git rev-parse --show-prefix)) { throw 'Run from the repository root.' }
$base = Run git rev-parse HEAD
Assert-Checkout main $base
$before = @{}
$after = @{}
foreach ($file in $files) { $before[$file] = Get-Content -Raw -LiteralPath $file }
$manifest = $before['package.json'] | ConvertFrom-Json -AsHashtable
$lock = $before['package-lock.json'] | ConvertFrom-Json -AsHashtable
$old = $manifest.version
if ($old -notmatch $stable -or $manifest.name -cne $package -or $manifest.bb.name -cne 'Delegate' -or
    $lock.name -cne $package -or $lock.version -cne $old -or
    $lock.packages[''].name -cne $package -or $lock.packages[''].version -cne $old) {
    throw 'Package and lock metadata must agree.'
}
$series = $old.Substring(0, $old.LastIndexOf('.'))
if (!$Version.StartsWith("$series.") -or [bigint]$Version.Split('.')[2] -le [bigint]$old.Split('.')[2]) {
    throw 'Choose a higher patch version. Review and update the README range manually for a new series.'
}
foreach ($file in 'package.json', 'package-lock.json') {
    $pattern = '(?m)^  "version": "' + [regex]::Escape($old) + '",'
    $after[$file] = Replace-Once $before[$file] $pattern ('  "version": "' + $Version + '",')
}
$pattern = '(?m)^    "": \{\r?\n      "name": "bb-plugin-delegate",\r?\n      "version": "'
$after['package-lock.json'] = Replace-Once $after['package-lock.json'] ("($pattern)" + [regex]::Escape($old) + '",') ('${1}' + $Version + '",')
$pin = '`^{0}.0` tracks compatible `{0}.x` releases. To pin exactly `v{1}`, replace `@^{0}.0` with `@v{1}`.'
$after['README.md'] = Replace-Once $before['README.md'] ([regex]::Escape(($pin -f $series, $old))) ($pin -f $series, $Version)
if (!$after['README.md'].Contains("$repo.git@^$series.0'")) { throw 'Check the README install range.' }

$origin = Get-Remote
$identity = $origin.Summary
$remoteMain = $origin.Main
Write-Host "$identity`n$package $old -> $Version | $tag | main: $base`nOutstanding commits:"
Run git --no-pager log --oneline "$remoteMain..$base"
if ($NotesFile) {
    $notes = Get-Content -Raw -LiteralPath $NotesFile
} else {
    Run git merge-base --is-ancestor "refs/tags/v$old" $base
    $notes = (Run git log --reverse '--format=- %s' "refs/tags/v$old..$base") -join "`n"
}
if ([string]::IsNullOrWhiteSpace($notes)) { throw 'Supply a non-empty -NotesFile.' }
$subject = "Prepare $title release metadata"
Write-Host "git switch -c $branch $base`nUpdate package.json, both lock roots and README pin to $Version (keep ^$series.0)."
Write-Host "git add -- $files`nnpm run verify`nbb plugin publish --check`ngit commit -m '$subject'"
$create = @('release', 'create', $tag, '--repo', "github.com/$repo", '--verify-tag', '--title', $title, "--notes=$notes")
$createText = "gh release create $tag --repo github.com/$repo --verify-tag --title '$title' '--notes=" + $notes.Replace("'", "''") + "'"
function Show-Plan($sha) {
    Write-Host "$identity`n$package $Version | $tag | commit: $sha`nRelease notes:`n$notes`n`nCommands:"
    Write-Host "git -c tag.gpgSign=false tag $tag $sha"
    Write-Host "git push --atomic --no-follow-tags origin ${sha}:refs/heads/main ${sha}:refs/tags/$tag"
    Write-Host "git switch main`ngit merge --ff-only $sha`n$createText"
}
if ($DryRun) {
    Write-Host 'Dry run only. After checks, review and interactive confirmation:'
    Show-Plan '<release-SHA>'
    return
}
if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) { throw 'Use an interactive terminal.' }

$recovery = "Inspect git status and $branch. Resolve any edits before switching back to main."
try {
    Assert-Checkout main $base
    Run git switch -c $branch $base
    Assert-Checkout $branch $base
    foreach ($file in $files) {
        if ((Get-Content -Raw -LiteralPath $file) -cne $before[$file]) { throw "$file changed." }
        Set-Content -LiteralPath $file -Value $after[$file] -NoNewline -Encoding utf8NoBOM
    }
    Run git add '--' @files
    if (((Run git diff --cached --name-only) | Sort-Object) -join ',' -cne (($files | Sort-Object) -join ',')) {
        throw 'Unexpected staged paths.'
    }
    $tree = Run git write-tree
    Run npm run verify
    Run bb plugin publish --check
    if ((Run git branch --show-current) -cne $branch -or (Run git rev-parse HEAD) -cne $base -or
        (Run git write-tree) -cne $tree -or (Run git diff --name-only) -or
        (Run git ls-files --others --exclude-standard)) { throw 'Checkout changed during checks.' }
    Run git commit -m $subject
    $sha = Run git rev-parse HEAD
    Assert-Checkout $branch $sha
    if ((Run git rev-parse 'HEAD^{tree}') -cne $tree -or (Run git log -1 --format=%P) -cne $base) {
        throw 'Unexpected release commit.'
    }
    Run git --no-pager diff $base $sha
    Show-Plan $sha
    if ((Read-Host "Type 'release $tag' to proceed") -cne "release $tag") {
        Write-Host "Cancelled. Kept $branch at $sha. No tag or push."
        return
    }
    if ((Get-Remote).Summary -cne $identity) { throw 'Account, origin or remote main changed.' }
    Assert-Checkout $branch $sha
    $recovery = "Inspect git ls-remote origin refs/heads/main refs/tags/$tag and local refs against $sha. Never force or move a tag."
    Run git -c tag.gpgSign=false tag $tag $sha
    Run git push --atomic --no-follow-tags origin "${sha}:refs/heads/main" "${sha}:refs/tags/$tag"
    Assert-Pushed
    $recovery += " Git push succeeded. Check local main and gh release view $tag --repo github.com/$repo. If absent and refs match, retry only:`n$createText"
    Run git switch main
    Assert-Checkout main $base
    Run git merge --ff-only $sha
    if ((Run git rev-parse refs/heads/main) -cne $sha) { throw 'Check local main.' }
    Assert-Pushed
    Run gh @create
    $release = Run gh release view $tag --repo "github.com/$repo" --json 'tagName,name,isDraft,isPrerelease,url' | ConvertFrom-Json
    if ($release.tagName -cne $tag -or $release.name -cne $title -or $release.isDraft -ne $false -or
        $release.isPrerelease -ne $false -or !$release.url) { throw 'Cannot verify published release.' }
    Assert-Pushed
    Write-Host "Published $($release.url) at $sha"
} catch {
    Write-Host $recovery
    throw
}
