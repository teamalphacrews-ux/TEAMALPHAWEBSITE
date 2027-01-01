#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p build/checks
src=app/src/main/java/com/studioxos/mobile/beta
javac --release 17 -d build/checks "$src/StudioPolicy.java" "$src/Transfer.java" test/StudioChecks.java
java -cp build/checks com.studioxos.mobile.beta.StudioChecks
node --test test/*.test.cjs
