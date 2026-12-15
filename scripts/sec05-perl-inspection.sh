#!/bin/sh
# Run via stdin inside an already verified digest; never load the affected module.
set -eu
uid=$(id -u)
test "$uid" -ne 0
grep -Eq '^CapEff:[[:space:]]*0000000000000000$' /proc/self/status
grep -Eq '^NoNewPrivs:[[:space:]]*1$' /proc/self/status
printf 'UID=%s\nCAP_EFF=0\nNO_NEW_PRIVS=1\n' "$uid"
inventory=$(dpkg-query -W -f='${binary:Package}\t${db:Status-Status}\t${Version}\n')
printf '%s\n' "$inventory" | awk '$1 ~ /^perl($|[-:])/ {print}'
if printf '%s\n' "$inventory" | awk '$1 ~ /^perl-modules-/ && $2 == "installed" {found=1} END {exit !found}'; then
  printf '%s\n' PERL_MODULES_PACKAGE=present
else
  printf '%s\n' PERL_MODULES_PACKAGE=absent
fi
command -v perl >/dev/null
perl -e '
  my @found;
  for my $dir (@INC) {
    next if ref($dir);
    my $path = "$dir/Module/Load.pm";
    push @found, $path if -e $path || -l $path;
  }
  print "$_\n" for @found;
  print "MODULE_LOAD_INC=", (@found ? "present" : "absent"), "\n";
'
# Search the normal system and application installation trees, not mounted
# host data. An unreadable tree is a failed inspection, not evidence of absence.
found=$(find /usr /app /opt -path '*/Module/Load.pm' -print)
if test -n "$found"; then
  printf '%s\nMODULE_LOAD_SEARCH=present\n' "$found"
else
  printf '%s\n' MODULE_LOAD_SEARCH=absent
fi
printf '%s\n' SEC05_PERL_INSPECTION_COMPLETE
