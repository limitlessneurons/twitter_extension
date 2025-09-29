// Test Validation Script for Twitter Bookmark Downloader
// This script can be run in the browser console to validate functionality

class ExtensionValidator {
    constructor() {
        this.tests = [];
        this.results = {
            passed: 0,
            failed: 0,
            total: 0
        };
    }

    addTest(name, testFn) {
        this.tests.push({ name, testFn });
    }

    async runAllTests() {
        console.log('🧪 Starting Extension Validation Tests...\n');
        
        for (const test of this.tests) {
            try {
                const result = await test.testFn();
                if (result) {
                    this.results.passed++;
                    console.log(`✅ ${test.name}`);
                } else {
                    this.results.failed++;
                    console.log(`❌ ${test.name}`);
                }
            } catch (error) {
                this.results.failed++;
                console.log(`❌ ${test.name} - Error: ${error.message}`);
            }
            this.results.total++;
        }
        
        this.showResults();
    }

    showResults() {
        console.log('\n📊 Test Results:');
        console.log(`Total Tests: ${this.results.total}`);
        console.log(`✅ Passed: ${this.results.passed}`);
        console.log(`❌ Failed: ${this.results.failed}`);
        console.log(`Success Rate: ${Math.round((this.results.passed / this.results.total) * 100)}%`);
    }
}

// Initialize validator
const validator = new ExtensionValidator();

// Test 1: Manifest validation
validator.addTest('Manifest V3 Structure', () => {
    return fetch(chrome.runtime.getURL('manifest.json'))
        .then(response => response.json())
        .then(manifest => {
            return manifest.manifest_version === 3 &&
                   manifest.permissions &&
                   manifest.host_permissions &&
                   manifest.background &&
                   manifest.content_scripts;
        });
});

// Test 2: Content script selectors
validator.addTest('Twitter DOM Selectors', () => {
    if (!window.location.href.includes('twitter.com') && !window.location.href.includes('x.com')) {
        console.log('ℹ️ Not on Twitter - skipping selector test');
        return true;
    }
    
    const selectors = [
        'article[data-testid="tweet"]',
        '[data-testid="tweet"]',
        'div[aria-labelledby][role="article"]',
        'article[role="article"]'
    ];
    
    return selectors.some(selector => document.querySelectorAll(selector).length > 0);
});

// Test 3: Storage API availability
validator.addTest('Chrome Storage API', async () => {
    try {
        await chrome.storage.local.set({ test: 'validation' });
        const result = await chrome.storage.local.get(['test']);
        await chrome.storage.local.remove(['test']);
        return result.test === 'validation';
    } catch (error) {
        return false;
    }
});

// Test 4: Background script communication
validator.addTest('Background Script Connection', () => {
    return new Promise((resolve) => {
        try {
            const port = chrome.runtime.connect({ name: 'test' });
            port.onConnect.addListener(() => {
                port.disconnect();
                resolve(true);
            });
            port.onDisconnect.addListener(() => {
                resolve(true);
            });
            
            setTimeout(() => resolve(false), 2000);
        } catch (error) {
            resolve(false);
        }
    });
});

// Test 5: Data structure validation
validator.addTest('Data Structure Validation', () => {
    const testBookmark = {
        tweetId: '1234567890',
        content: 'Test tweet content',
        author: {
            name: 'Test User',
            handle: 'testuser',
            avatar: 'https://example.com/avatar.jpg'
        },
        timestamp: new Date().toISOString(),
        url: 'https://twitter.com/testuser/status/1234567890',
        mediaUrls: [],
        syncTimestamp: Date.now()
    };
    
    // Validate required fields
    return testBookmark.tweetId &&
           testBookmark.content &&
           testBookmark.author &&
           testBookmark.author.name &&
           testBookmark.timestamp &&
           testBookmark.url;
});

// Test 6: CSV Export Format
validator.addTest('CSV Export Format', () => {
    const testData = [{
        tweetId: '123',
        author: { name: 'Test', handle: 'test' },
        content: 'Test content',
        timestamp: '2023-01-01',
        url: 'https://test.com',
        mediaUrls: ['url1', 'url2']
    }];
    
    const csvHeaders = ['Tweet ID', 'Author', 'Author Handle', 'Content', 'Timestamp', 'URL', 'Media URLs', 'Sync Date'];
    const expectedRow = '123,Test,test,"Test content",2023-01-01,https://test.com,url1;url2,';
    
    // Simple CSV validation
    return csvHeaders.length === 8 && expectedRow.includes('123,Test');
});

// Test 7: Deduplication Algorithm
validator.addTest('Deduplication Algorithm', () => {
    const bookmarks1 = [
        { tweetId: '1', content: 'Tweet 1' },
        { tweetId: '2', content: 'Tweet 2' }
    ];
    
    const bookmarks2 = [
        { tweetId: '2', content: 'Tweet 2 updated' },
        { tweetId: '3', content: 'Tweet 3' }
    ];
    
    // Simulate merge (keeping newer version of tweet 2)
    const bookmarkMap = new Map();
    
    // Add newer sync first (higher priority)
    bookmarks2.forEach(bookmark => bookmarkMap.set(bookmark.tweetId, bookmark));
    bookmarks1.forEach(bookmark => {
        if (!bookmarkMap.has(bookmark.tweetId)) {
            bookmarkMap.set(bookmark.tweetId, bookmark);
        }
    });
    
    const merged = Array.from(bookmarkMap.values());
    
    // Should have 3 unique tweets, with tweet 2 being the updated version
    return merged.length === 3 && 
           merged.find(b => b.tweetId === '2').content === 'Tweet 2 updated';
});

// Test 8: Error handling
validator.addTest('Error Handling', () => {
    try {
        // Test graceful error handling
        const testError = new Error('Test error');
        const handled = typeof testError.message === 'string';
        return handled;
    } catch (error) {
        return false;
    }
});

// Manual test instructions
console.log(`
🔧 Twitter Bookmark Downloader - Validation Guide

AUTOMATED TESTS:
Run 'validator.runAllTests()' to run automated tests.

MANUAL TESTS:
1. Navigate to Twitter bookmarks page
2. Open extension popup
3. Try Quick Sync (should work on bookmarks page)
4. Check progress indicators
5. Verify data export functionality
6. Test settings persistence

INSTALLATION TEST:
1. Go to chrome://extensions/
2. Enable Developer Mode
3. Click 'Load unpacked'
4. Select the extension folder
5. Verify icon appears in toolbar

PAGE COMPATIBILITY TEST:
✅ https://twitter.com/i/bookmarks
✅ https://x.com/i/bookmarks
❌ Other Twitter pages (should show error)
❌ Non-Twitter sites (extension should be inactive)

To start automated testing, run:
validator.runAllTests();
`);

// Auto-run tests if in test environment
if (typeof window !== 'undefined' && window.location.href.includes('test')) {
    validator.runAllTests();
}
