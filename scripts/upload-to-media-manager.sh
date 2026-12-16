#!/bin/bash

# Simple Media Manager - File Upload Script
# This script uploads a file to the media manager API and copies the share link to clipboard

# ============================================
# CONFIGURATION - Update these values
# ============================================
API_URL="https://media.hieunguyen.dev"
AUTH_TOKEN="YOUR_AUTH_TOKEN_HERE"

# ============================================
# Script Logic - No need to modify below
# ============================================

if [ -z "$1" ]; then
    osascript -e 'display notification "No file provided" with title "Media Manager" subtitle "Error"'
    exit 1
fi

FILE_PATH="$1"

if [ ! -f "$FILE_PATH" ]; then
    osascript -e 'display notification "File not found" with title "Media Manager" subtitle "Error"'
    exit 1
fi

# Notification text goes inside an AppleScript string, so strip double quotes and backslashes
notify() {
    local subtitle="${1//[\"\\]/}" message="${2//[\"\\]/}"
    osascript -e "display notification \"$message\" with title \"Media Manager\" subtitle \"$subtitle\""
}

FILENAME=$(basename "$FILE_PATH")
EXTENSION="${FILENAME##*.}"
EXTENSION_LOWER=$(echo "$EXTENSION" | tr '[:upper:]' '[:lower:]')

case "$EXTENSION_LOWER" in
    jpg|jpeg) MIME_TYPE="image/jpeg" ;;
    png) MIME_TYPE="image/png" ;;
    gif) MIME_TYPE="image/gif" ;;
    webp) MIME_TYPE="image/webp" ;;
    svg) MIME_TYPE="image/svg+xml" ;;
    mp4) MIME_TYPE="video/mp4" ;;
    webm) MIME_TYPE="video/webm" ;;
    ogg) MIME_TYPE="video/ogg" ;;
    mov) MIME_TYPE="video/quicktime" ;;
    pdf) MIME_TYPE="application/pdf" ;;
    csv) MIME_TYPE="text/csv" ;;
    json) MIME_TYPE="application/json" ;;
    zip) MIME_TYPE="application/zip" ;;
    xlsx) MIME_TYPE="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ;;
    md|markdown) MIME_TYPE="text/markdown" ;;
    *)
        notify "Error" "Unsupported file type: $EXTENSION"
        exit 1
        ;;
esac

# Send the file in 8MB chunks: the server's proxy drops any single request that runs past 60s.
# Must match CHUNK_SIZE in src/lib/chunk-size.ts.
CHUNK_SIZE=8388608
SIZE=$(stat -f%z "$FILE_PATH")
TOTAL=$(( (SIZE + CHUNK_SIZE - 1) / CHUNK_SIZE ))
[ "$TOTAL" -lt 1 ] && TOTAL=1
SIZE_MB=$(( SIZE / 1048576 ))
UPLOAD_ID=$(uuidgen | tr '[:upper:]' '[:lower:]')
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

notify "Uploading" "$FILENAME ($SIZE_MB MB)"

json_field() {
    python3 -c "import sys, json; print(json.load(sys.stdin).get('$1', ''))" 2>/dev/null
}

LAST_STEP=0
for (( i = 0; i < TOTAL; i++ )); do
    dd if="$FILE_PATH" of="$TMP_DIR/chunk" bs=$CHUNK_SIZE skip=$i count=1 2>/dev/null

    for attempt in 1 2 3; do
        RESPONSE=$(curl -s --max-time 600 -w '\n%{http_code}' -X POST "${API_URL}/api/media/chunk" \
            -H "Authorization: Bearer ${AUTH_TOKEN}" \
            --form-string "uploadId=$UPLOAD_ID" \
            --form-string "index=$i" \
            --form-string "total=$TOTAL" \
            --form-string "name=$FILENAME" \
            --form-string "size=$SIZE" \
            --form-string "type=$MIME_TYPE" \
            -F "chunk=@$TMP_DIR/chunk;type=application/octet-stream")
        CODE=$(printf '%s' "$RESPONSE" | tail -n 1)
        BODY=$(printf '%s' "$RESPONSE" | sed '$d')

        [[ "$CODE" == 2* ]] && break

        # Retry network drops (000) and server errors; anything else is a real rejection
        if [[ "$CODE" != "000" && "$CODE" != 5* ]] || [ "$attempt" -eq 3 ]; then
            ERROR_MSG=$(printf '%s' "$BODY" | json_field error)
            [ -z "$ERROR_MSG" ] && ERROR_MSG="Upload failed (HTTP $CODE) at $(( i * 100 / TOTAL ))%"
            notify "Upload failed: $FILENAME" "$ERROR_MSG"
            exit 1
        fi
        sleep "$attempt"
    done

    # Progress notification every 10%
    STEP=$(( (i + 1) * 10 / TOTAL ))
    if [ "$STEP" -gt "$LAST_STEP" ] && [ "$i" -lt $(( TOTAL - 1 )) ]; then
        LAST_STEP=$STEP
        SENT_MB=$(( (i + 1) * CHUNK_SIZE / 1048576 ))
        notify "Uploading $FILENAME" "$(( STEP * 10 ))% · $SENT_MB / $SIZE_MB MB"
    fi
done

SHARE_LINK=$(printf '%s' "$BODY" | json_field shareLink)
if [ -n "$SHARE_LINK" ]; then
    echo -n "$SHARE_LINK" | pbcopy
    notify "Upload successful" "Link copied to clipboard!"
    exit 0
fi

notify "Upload failed: $FILENAME" "Server returned an unexpected response"
exit 1
