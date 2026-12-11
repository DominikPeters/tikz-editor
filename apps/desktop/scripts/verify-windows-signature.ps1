param(
  [Parameter(Mandatory)][string]$Path,
  [Parameter(Mandatory)][string]$SigningPolicy
)

$ErrorActionPreference = "Stop"
$signature = Get-AuthenticodeSignature -LiteralPath $Path
$certificate = $signature.SignerCertificate
if ($null -eq $certificate -or $signature.Status -eq "HashMismatch") {
  throw "$Path does not have an intact Authenticode signature ($($signature.Status))."
}

if ($SigningPolicy -eq "release-signing") {
  $publisher = $certificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
  if ($signature.Status -ne "Valid" -or $publisher -ne "SignPath Foundation") {
    throw "Expected a trusted SignPath Foundation signature on $Path. Found '$publisher' ($($signature.Status))."
  }
}
