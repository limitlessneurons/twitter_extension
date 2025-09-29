# Twitter Bookmark Downloader

A powerful Chrome/Firefox browser extension that downloads and manages your Twitter bookmarks with advanced synchronization and export features.

## 📚 Features

- **Two Sync Modes**: Quick Sync (latest 200 bookmarks) and Full Sync (all available bookmarks)
- **Comprehensive Data Extraction**: Tweet content, author info, timestamps, URLs, and media attachments
- **Intelligent Storage**: Never loses previous syncs - maintains complete sync history
- **Advanced Deduplication**: Merges multiple syncs while removing duplicates by tweet ID
- **Export Options**: Download bookmarks as JSON or CSV
- **Human-like Scrolling**: Configurable scrolling patterns to avoid detection
- **Progress Tracking**: Real-time sync progress with detailed statistics
- **Error Handling**: Robust error handling with user feedback
- **Settings Customization**: Adjustable scroll delays and sync limits

## 🚀 Installation

### Chrome/Chromium

1. **Download the Extension**:
   ```bash
   git clone <repository-url>
   cd twitter_bookmark_ext
   ```

2. **Open Chrome Extensions Page**:
   - Navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)

3. **Load the Extension**:
   - Click "Load unpacked"
   - Select the `extension/` folder from this project

4. **Verify Installation**:
   - The Twitter Bookmark Downloader icon should appear in your toolbar
   - Pin it for easy access

### Firefox

1. **Download the Extension** (same as Chrome steps 1)

2. **Open Firefox Add-ons Page**:
   - Navigate to `about:debugging`
   - Click "This Firefox"

3. **Load Temporary Add-on**:
   - Click "Load Temporary Add-on..."
   - Select the `manifest.json` file in the `extension/` folder

## 📖 Usage Guide

### Initial Setup

1. **Navigate to Twitter Bookmarks**:
   - Go to [Twitter.com](https://twitter.com) or [X.com](https://x.com)
   - Log into your account
   - Navigate to your bookmarks page (`/bookmarks`)

2. **Open the Extension**:
   - Click the extension icon in your browser toolbar
   - The popup interface will appear

### Performing Syncs

#### Quick Sync
- **Purpose**: Download latest 200 bookmarks (configurable)
- **Best for**: Regular updates and new bookmarks
- **Time**: ~30 seconds - 2 minutes
- **Usage**: Click "Quick Sync" button

#### Full Sync
- **Purpose**: Download all available bookmarks
- **Best for**: Initial setup or comprehensive backup
- **Time**: 5-30 minutes (depends on bookmark count)
- **Usage**: Click "Full Sync" button

### Sync Process

1. **Preparation Phase**:
   - Extension verifies you're on the bookmarks page
   - Initializes scraping components

2. **Scrolling Phase**:
   - Automatically scrolls through your bookmarks
   - Uses human-like scrolling patterns (if enabled)
   - Extracts tweet data in real-time

3. **Completion Phase**:
   - Processes and deduplicates data
   - Saves to browser storage
   - Updates statistics

### Data Management

#### Storage Schema
```json
{
  "syncs": {
    "sync_[timestamp]": {
      "id": "sync_[timestamp]",
      "type": "quick|full",
      "timestamp": 1234567890,
      "bookmarks": [...],
      "count": 150,
      "duration": 45000
    }
  },
  "merged": {
    "last_updated": 1234567890,
    "source_syncs": ["sync_123", "sync_456"],
    "bookmarks": [...],
    "count": 500
  }
}
```

#### Exported Data Structure
Each bookmark contains:
```json
{
  "tweetId": "1234567890",
  "content": "Tweet text content",
  "author": {
    "name": "Display Name",
    "handle": "username",
    "avatar": "https://..."
  },
  "timestamp": "2023-01-01T00:00:00.000Z",
  "url": "https://twitter.com/username/status/1234567890",
  "mediaUrls": ["https://pbs.twimg.com/media/..."],
  "syncId": "sync_1234567890",
  "syncType": "quick|full",
  "syncTimestamp": 1234567890
}
```

### Export Options

#### JSON Export
- **Format**: Structured JSON with full metadata
- **Best for**: Developers, data analysis, backup
- **Filename**: `twitter_bookmarks_YYYY-MM-DD-HH-mm-ss.json`

#### CSV Export
- **Format**: Spreadsheet-compatible with key fields
- **Best for**: Excel analysis, reporting, sharing
- **Filename**: `twitter_bookmarks_YYYY-MM-DD-HH-mm-ss.csv`
- **Columns**: Tweet ID, Author, Handle, Content, Timestamp, URL, Media URLs, Sync Date

## ⚙️ Settings

### Scrolling Configuration

- **Human-like Scrolling**: Mimics natural scrolling patterns
- **Scroll Delay**: Time between scroll actions (500-5000ms)
- **Quick Sync Limit**: Maximum bookmarks for quick sync (50-500)

### Recommended Settings

- **For Large Collections**: Enable human-like scrolling, 1500ms delay
- **For Speed**: Disable human-like scrolling, 800ms delay
- **For Stealth**: Enable human-like scrolling, 2000ms delay

## 🔧 Technical Details

### Architecture

```
┌─────────────┐    ┌──────────────┐    ┌─────────────┐
│   Popup     │────│  Background  │────│   Content   │
│   (UI)      │    │   (Storage)  │    │ (Scraping)  │
└─────────────┘    └──────────────┘    └─────────────┘
```

### Key Components

1. **Popup Interface** (`popup.html/js/css`):
   - User interface and controls
   - Statistics and progress display
   - Settings management

2. **Background Script** (`background.js`):
   - Service worker for Chrome Manifest V3
   - Storage coordination and sync management
   - Message passing between components

3. **Content Script** (`content.js`):
   - Twitter DOM interaction and scraping
   - Auto-scroll implementation
   - Data extraction and processing

### Browser Compatibility

- ✅ Chrome/Chromium 88+
- ✅ Firefox 89+
- ✅ Edge 88+
- ❌ Safari (requires conversion)

## 🛡️ Privacy & Security

### Data Storage
- All data stored locally in browser
- No external servers or cloud storage
- Data persists until manually cleared

### Rate Limiting Protection
- Human-like scrolling patterns
- Configurable delays between actions
- Respects Twitter's loading patterns

### Permissions Used
- `storage`: Save bookmarks locally
- `activeTab`: Access current tab content
- `scripting`: Inject content script
- `host_permissions`: Access Twitter/X domains

## 🚨 Important Notes

### Rate Limiting
- Twitter may rate limit aggressive scraping
- Use human-like scrolling for large collections
- Take breaks between full syncs
- Monitor for "Rate limit exceeded" messages

### Page Requirements
- Must be logged into Twitter/X
- Must be on the bookmarks page (`/bookmarks`)
- JavaScript must be enabled
- Pop-up blockers may interfere

### Data Limitations
- Only accesses publicly visible bookmarks
- Cannot retrieve deleted tweets
- Media URLs may expire over time
- Historical data depends on Twitter's loading

## 🔍 Troubleshooting

### Common Issues

#### "No bookmarks found"
- Verify you're on the correct bookmarks page
- Check if you have any bookmarks
- Try refreshing the page and restarting sync

#### "Sync failed" / "Rate limited"
- Wait 15-30 minutes before trying again
- Increase scroll delay in settings
- Try quick sync instead of full sync

#### "Content script failed"
- Refresh the Twitter page
- Try disabling other extensions temporarily
- Check browser console for errors

#### Extension not working
- Verify extension is enabled
- Check if you're on Twitter/X domain
- Try reloading the extension

### Debug Mode

1. Open browser developer tools (F12)
2. Check console for error messages
3. Look for extension-specific logs
4. Report issues with console output

## 📊 Performance Tips

### For Large Collections (1000+ bookmarks)
- Use Full Sync during off-peak hours
- Enable human-like scrolling
- Set scroll delay to 1500-2000ms
- Be patient - may take 15-30 minutes

### For Regular Updates
- Use Quick Sync daily/weekly
- Set lower scroll delays (800-1000ms)
- Monitor for duplicates in merged data

### Storage Management
- Export data regularly as backup
- Clear sync history periodically (keeps bookmarks)
- Monitor browser storage usage

## 🤝 Contributing

### Development Setup
```bash
git clone <repository-url>
cd twitter_bookmark_ext
# Make changes to extension/ files
# Load unpacked extension in browser
```

### Code Structure
- Modern ES6+ JavaScript
- Chrome Extension Manifest V3
- Comprehensive error handling
- Modular architecture

## 📄 License

MIT License - See LICENSE file for details

## ⚠️ Disclaimer

This extension is for personal use only. Users are responsible for complying with Twitter's Terms of Service and applicable laws. The developers are not responsible for any account restrictions or data loss.

---

**Version 1.0.0** | Built with ❤️ for Twitter power users
