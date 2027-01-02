# Blad

A PDF reader for Windows without ads, accounts or tracking. Blad only uses the internet to look for new versions of itself on GitHub, which you can turn off, and to get the natural voices from there if you ask for them. Web links in a PDF open in your browser.

## Install

Download `Blad-Setup-2.0.0.exe` from [Releases](https://github.com/alexherm33/blad/releases/latest) and run it. (**Code > Download ZIP** only holds the source code.) It installs for your Windows account only, so no administrator password is needed. After that Blad keeps itself up to date (see [Updates](#updates)). A version without that, older than 1.7.0, is updated by closing Blad and running the new installer. Your settings, recent files and signatures stay.

The installer is not signed with a paid certificate, so Windows may say "Windows protected your PC". Choose **More info**, then **Run anyway**.

To open every PDF with Blad: click **Always open PDFs with Blad** on the home screen, search for `.pdf` and pick Blad.

## What it does

| | |
|---|---|
| Read | Tabs, search, bookmarks, links, zoom, two pages side by side, full screen, dark pages. Reopens a file where you left off. |
| Table of contents | Click any line of a table of contents to go to its page, also when the PDF has no links there. |
| Link preview | Point at a link inside the document, and a small window shows where it leads. |
| Read aloud | Reads a document to you with natural voices, sentence by sentence, without sending the text anywhere. |
| Sound file | Has pages read into a file that you can play on your phone. |
| Go on where you left off | Opens your documents again the way they were, if you want that. |
| Closed tabs | **Ctrl+Shift+T** brings back a tab you closed, at the same page. |
| Pinned documents | Keeps the PDFs you use often at the top of the home screen. |
| Find any command | **Ctrl+K** opens a search box for everything Blad can do. |
| Search a folder | Finds a word in all PDFs of a folder, such as your course notes, and opens the right page. |
| Side by side | Two PDFs next to each other, each with its own tools and page. |
| Mark up | Highlight, underline and strike out text. Draw by hand or with lines, arrows and boxes. Type on the page, add images, attach notes to marks. |
| Stamp | Approved, Paid, Received, Draft, Copy, Confidential or your own words, with today's date if you like. |
| Search scans | Reads the text in scanned pages, so you can search, select and copy it. |
| Recover | Offers unsaved work back after a crash or power cut. |
| Fill in and sign | Form fields, including sums the form works out itself. Draw, type or photograph a signature. |
| Pages | Turn, move, delete, add, copy to a new PDF. Combine PDFs and images. Page changes can be undone. |
| Black out | Makes a copy of a PDF in which private details are really gone, not just covered. |
| Note pages | Add a lined or squared page next to a slide to write or draw on. |
| Copy with source | Copies the selected text as one paragraph, with the file name and page number. |
| Print | All pages or a range, with your marks. |
| Study summary | Everything you highlighted and noted on one sheet, with page numbers. Save it as a PDF or copy it into Word. |
| Test yourself | Covers the words you highlighted, so you can check whether you know them. |
| Cover the answers | Drag boxes over solutions or the labels in a diagram, and click one to see what is under it. Also on scans and pictures. |
| Focus timer | Work in rounds of 25 minutes with breaks in between, like the Pomodoro technique. |
| Study time | See how long you really studied: today, per day of the week and per document. |
| Sync | Go on where you were on another computer: study time, pages, pinned documents and covered answers, through your own OneDrive or Dropbox folder. |
| Themes | Light, Dark, Old paper, Black, and twelve with a picture behind the window: Nebula, Earth, Mountains, Northern lights, Cherry blossom, Summer lake, Old town, Evening canal, Golden Gate, Neon harbour, Deep sea and Sunrise. |

Marks are saved as standard PDF annotations, so other readers show them and you can change them later. Press **F1** in a document for the keyboard shortcuts. Other programs may call an underline a highlight, and a line, arrow, box or stamp a drawing or picture, because that is how Blad stores them.

### Table of contents

Many PDFs list their chapters without links, or link only some of the lines. Blad finds those lines itself: click the title, the dots or the page number, and **Alt+Left** takes you back. The links are only on screen; your file stays as it is.

### Link preview

Rest the mouse on a link to another place in the same document, such as “see figure 3” or a line in the table of contents, or go to it with **Tab**. A small window shows that place, so you don’t lose yours. It doesn’t appear for what is on screen already, or while you draw. Something you covered on that page stays covered. Turn it off under **Settings > General**.

### Read aloud

Click the speaker at the top right, press **Ctrl+Shift+U**, or select some text and right-click it. Blad reads on from what is on the screen, or only what you selected, and marks the sentence and the word it is at. In the small player you can pause, go a sentence or a paragraph back or forward, choose a voice and a speed from 0.5 to 3 times, read only some pages, and let it stop after a while. Drag the player where you like, or make it smaller.

It goes on when you minimise Blad or look at another tab. Page numbers and lines that come back at the top or bottom of every page are skipped, and columns are read one after the other. A table is read row by row, from left to right, and every cell as a whole. Formulas are read as people say them, with fractions, roots and powers: “x squared plus three equals twelve”. Signs like these are said best by the natural voices, in Dutch and English. A formula that is a picture is skipped. References to sources, such as [12] or (Jansen, 2019), and the numbers of notes are left out, unless you turn that off under **Settings > Reading aloud**. A scan has no text to read until you [make it searchable](#search-in-scans).

**Natural voices.** The voices of Windows sound like a robot, and there may be none for your language. Blad has two that sound much more human: Daan for Dutch and Alba for English. It offers them the first time it reads such a text to you: click **Get natural voices**, or go to **Settings > Reading aloud**. It is a download of 357 MB, once. Meanwhile Blad reads on with a voice of Windows, and changes over when they are there. They work without the internet. While reading they use about 500 MB of memory. Other languages are read by the voices of Windows.

The natural voices read numbers, amounts and abbreviations as words: “€ 12,50” and “blz. 3 t/m 5” sound as they should. They pause at a comma, a little longer after a sentence, and longest after a heading or a paragraph. At the end of a question the voice goes up.

Every voice in the list runs on your computer, so nothing you read is sent anywhere. Voices of Windows that need the internet are not in it. A few of the voices of Windows don't say which word they are at; then only the sentence is marked.

### Save as a sound file

Choose **More > Save as a sound file**, the pages and a place. Daan or Alba reads them into an `.m4a` file, which phones and computers play; an hour takes about 45 MB. Each sentence gets the voice of its language, unless you choose one. Meanwhile you can go on working, and even close the document. If you let Blad read something aloud, the file waits. This needs the natural voices, and like them it works on this computer only.

On a Windows without the encoder for such files it becomes a `.wav`, which is much larger.

### Go on where you left off

Blad starts with the home screen. Under **Settings > General** you can let it open the documents of last time instead, open your pinned documents, or ask each time. Tabs come back in the same order, each at its page, zoom, rotation and sidebar, and two documents side by side come back side by side. Only the document on the screen is loaded at once; the others follow when you click them. **Restore the last session** is also on the home screen.

If a file has been moved, its tab stays, and you can show Blad where it is now. Passwords are never kept, so a protected PDF asks for its password again.

**Ctrl+Shift+T** opens the tab you closed last, and again for the one before. **Recently closed** on the home screen lists the last 25. Changes that you chose not to save don't come back.

### Pinned documents

Pin a document with the pin in the recent list, by right-clicking its tab, or with **More > Pinned to the home screen**. Drag the pinned documents into the order you like, or sort them by name or by when you opened them. With **F2** you give one a name of your own; the file keeps its name. A PDF stays where it is, and clearing the recent list doesn't remove a pin.

### Find any command

Press **Ctrl+K** and type what you want: `highlight`, `merge` or `night` all find something, also with a typing error. Start with `@` for open documents, `*` for pinned ones, `#` for bookmarks, `:45` for page 45 and `>` for commands only. What you use often moves up.

### Side by side

Choose **View > Side by side…** or press **F8**, and pick the PDF for the right half. Click in a half to work in it: the line at the top shows which one your keys are for, and saving, printing and testing yourself are about that one. **F6** moves to the other half. A third tab takes the place of the half you are in.

Drag the bar in the middle to give one half more room, or double-click it for equal halves. **View > Swap sides** exchanges them, and **View > Side by side** goes back to one. In a window that is too narrow for two, Blad shows the one you are in until there is room again.

### Search a folder

Click **Search a folder** on the home screen, or press **Ctrl+Shift+F**, and choose the folder with your PDFs. Blad looks in the folders inside it too, and remembers your choice. Type a word: for every file you get the pages that have it, with the words around it. Click one to open that page. Capitals and accents don't matter, so “cafe” also finds “café”. The find bar has a **Search a folder** link that takes your words along.

Scans are only searched once their text has been read (**More > Make scans searchable**, then save). Files with a password and files that OneDrive keeps only online are left out, and Blad lists them under the results. Nothing leaves your computer, and no copy of the text is kept on disk: Blad remembers it in memory until you close it.

### Copy with source

Select a sentence and click the third button under it, press **Ctrl+Shift+C**, or choose **More > Copy with source**. The clipboard gets `“the sentence” (Biology chapter 3.pdf, p. 12)`: lines are joined, words split at the end of a line are whole again, and the page number is the one printed on the page if the PDF has those. **Ctrl+C** still copies the text as it is.

### Black out

Choose **More > Black out private details**, drag a box over everything that must go, and press **Save a blacked-out copy**. Your own document doesn’t change.

- Every page with a box becomes a picture with the boxes already in it, so nothing is left underneath: no text, no form fields, no notes, no older version. You can’t select the text of those pages any more. The other pages keep theirs.
- Bookmarks, attachments, scripts, tags and details such as the title and the author stay out of the copy, because they can repeat what you blacked out.
- Before it saves, Blad tells you which names and numbers under the boxes can still be read on other pages. It can’t look for words in pictures, such as scans without text.
- If Blad can’t be sure that nothing stays behind in the other pages, it says so and offers to make every page a picture.

Look through the copy before you send it. Only you know what is private, and the name of the file counts too.

### Note pages

Choose **More > Add a note page…**, or find it next to **Add a blank page** at the left. Pick **Lined** or **Squared**, and the page comes after the current one, as large as that page. The lines are part of the page, so they print too. Write on it with the text or draw tool.

To have the slide and your notes next to each other, choose **View > Two pages wide**.

### Study summary

Highlight what matters while you read. Then open **Notes** at the left and choose **Study summary**, or use the **More** menu. You get every highlight, underlined text and note in reading order, each with its page number; click a number to go there. Struck out text is left out, unless you attached a note to it.

**By colour** puts what you marked in the same colour together. Click the name of a colour to give it your own title, such as Definitions for yellow. Blad remembers those titles for your other documents.

**Save as PDF** makes a new file, and **Copy** puts the summary on the clipboard for Word and other programs. If a highlight has no text under it, because the page is a scan or it lies on a drawing, the summary shows a picture of that part of the page. In a copy that is only a remark. To get text from scans, choose **More > Make scans searchable** first.

### Test yourself

Next to **Study summary** is **Test yourself**. Every highlight is covered with its own colour. Try to recall the words, then press **Space** to see them, and **→** if you knew them or **←** if you didn't. You can also click any cover you like. At the end you can practise only the ones you missed.

If you use several colours, the round buttons in the bar choose which ones are covered. The test starts at the page you are on, stops with **Esc**, and never changes your PDF.

### Cover the answers

Choose **More > Cover the answers**, or press **C**, and drag a box over everything you want to work out yourself. Click a box to move it or drag its corners; the small × or **Delete** removes it. Press **Done** or **Esc** when you are ready.

A click on a box shows what is under it, and the round button at its corner covers it again. **More > Cover all again** closes them all. Closed boxes cover the page previews too. While a box is closed, the words, links and fields under it can't be copied or reached with **Tab**. (Copying the whole document with **Ctrl+A** and **Ctrl+C** can still include them.) **Test yourself** asks for the boxes too.

Blad keeps the boxes apart from the PDF, so they are never printed and don’t come along when you send the file. With [sync](#use-blad-on-two-computers) they do appear on your other computer.

### Focus timer

Click the clock at the top right and choose **Start**. After 25 minutes Blad rings and suggests a break of 5 minutes; after four rounds the break is 15 minutes. If you are in another program, you get a Windows notification. The timer runs on when you change tabs or minimise Blad, and stops when you close it.

Under **Settings** in the timer you can change the times and the number of rounds, turn the sound off, or let breaks and rounds start by themselves. Even then it stops after the long break, so it doesn't keep ringing when you have left.

### Study time

Blad counts how long you study by itself. Open the focus timer to see today's total under **Studied today**, and click it for the whole week: a bar for each day and the time per document. Click a day to see only that day, or use the arrows for earlier weeks. Ctrl+K and "study time" opens it too.

Time counts while:

- a document is in front and you use it: scrolling, typing, marking or moving the mouse. Five minutes after the last time you did something it stops, so a document that stays open during lunch adds no hours;
- Blad reads aloud;
- a round of the focus timer runs, also when you work on paper or in another program.

Breaks of the timer and the time your computer sleeps don't count, and no minute counts twice. If you take notes in another program without the timer, Blad can't see that you are studying. It can't see whether you are concentrating either.

It all stays on your computer, for about a year. Under **Settings > Privacy** you can turn it off or clear it. A laptop and a desktop each keep their own time, unless you use sync.

### Use Blad on two computers

Keep your PDFs in a folder that OneDrive, Dropbox or a similar program syncs. Highlights and notes are saved in the PDF itself, so they come along once you save. Save and close a document on one computer before you open it on the other, or you can end up with two versions.

For the rest, open **Settings > Sync** on both computers and choose that same folder. Then these come along too:

- the page you were on. If the document is open already, Blad offers to go there and never turns the page by itself;
- pinned documents and their names, but not their order;
- the boxes of Cover the answers;
- study time, added up over your computers. If you use both at the same moment, that moment counts on both.

Pages, pins and boxes only come along for PDFs in the folder. If something changed on both computers, the newest change wins. Blad looks every 20 seconds, and the rest depends on how fast the other program syncs.

Blad itself sends nothing over the internet for this. It writes one small file per computer in **Blad sync** inside the folder, with the names of your PDFs and your study times, so the company that syncs the folder stores those too. Your settings and signatures are never in it. Clearing study time or where you were does so on all your computers. **Turn off** takes the file of this computer away again.

### Themes

Choose one on the home screen, or in a document with **View > Theme**. The picture themes move slowly: in Earth the globe turns under its clouds, in Mountains clouds and mist drift by, and in Northern lights the light waves over the fjord and glows along in the water. In Cherry blossom and Summer lake clouds drift, water falls and petals come down, in Old town a breeze goes through the tree, the ivy and the flowers above the river, and in Evening canal the lights of the houses move on the water. In Golden Gate clouds drift past, a gull flies by and a sailing boat crosses the bay. In Neon harbour it rains on a tram stop by the water, signs flicker, and a train and flying cars pass by. Untick **Let the background move slowly** to stop that. It also stays still when animations are turned off in Windows. A theme only changes Blad, never your PDFs. To darken the pages themselves, use **View > Dark pages**.

Mountains is based on a [photograph](https://unsplash.com/photos/qJvpykJ5SKs) by Gabriel Garcia Marengo (Unsplash License). Blad uses a version of it that was reworked with AI, cut into layers. The pictures of Earth, Northern lights, Cherry blossom, Summer lake, Old town, Evening canal and Golden Gate were made with AI.

### Search in scans

Choose **More > Make scans searchable**, or click **Make them searchable** in the search bar. Pick the languages in the document: Dutch, English, French or German. Then save, and the text is in the PDF for other programs too.

The reading happens on your computer, without internet. You can keep reading and marking meanwhile, or stop halfway and keep what is done. Clear, printed text works best, also when the paper is up to about 10 degrees crooked. It is not made for handwriting. Turn pages that lie on their side first.

### Updates

Blad looks for a new version shortly after it starts and then every few hours, and downloads it in the background. When it is ready, a button appears at the top. Click it and choose **Install and restart**: Blad first asks about unsaved changes, installs the new version and opens again with your documents. Nothing is installed until you ask for it.

Only GitHub is contacted, to check for a new version and to download it, and for the natural voices if you ask for them. Your documents and anything about you are never sent. To stop Blad looking by itself, untick **Look for updates automatically** on the home screen. **Check for updates** there still works.

### Unsaved work

About three seconds after a change, Blad puts a copy in `%APPDATA%\Blad\recovery`. With very large files it does so less often. The copy is removed when you save, or close without saving. If Blad stops unexpectedly, it offers the copies the next time it starts. Your own file only changes when you save.

The copies are not encrypted, except those of PDFs that have a password themselves.

## What it does not do

- Change text that is already in a PDF.
- Convert to Word or Excel.
- Sign with a digital certificate, or check such signatures. The signature tool places an image of your signature. Changing a certificate-signed PDF can make that signature invalid.

Turning a page or making scans searchable in a password-protected PDF keeps the password, but replaces a separate owner password, if there was one, with yours.

## For developers

```
npm install      # once
npm start        # run from source
npm test         # unit tests and tests that drive the real app (about a minute)
npm run dist     # build the installer into dist\
```

Built on Electron, [PDF.js](https://mozilla.github.io/pdf.js/), [pdf-lib](https://github.com/cantoo-scribe/pdf-lib), [ONNX Runtime](https://onnxruntime.ai) for the natural voices and, for scans, [Tesseract.js](https://github.com/naptha/tesseract.js).

- `src/main` opens and saves files, prints and keeps settings. It is the only part that can touch the disk.
- `src/renderer/shell.js` is the window: tabs, home screen, closing. Every document runs in its own frame, because PDF.js looks up form fields across the whole page and two open forms would otherwise mix.
- `src/main/updates.js` finds, downloads and starts new versions. It only takes a release on GitHub with a tag like `v1.7.0` and an installer named `Blad-Setup-1.7.0.exe`.
- `src/main/timer.js` keeps the time of the focus timer, because Windows slows down the clocks of a minimised window. `src/renderer/timer.js` shows it.
- `src/main/study-time.js` counts study time: the window only tells it what is on screen, what is read aloud and that someone is there. `src/renderer/study-dialog.js` shows it, `study-time.mjs` does the sums.
- `src/main/sync.js` keeps computers alike through a folder. Each writes only its own file there, and for every document the newest change wins.
- `src/renderer/themes.json` and `themes.css` hold the themes. A new one needs an entry in both. `node build/scenes.mjs nebula` paints a picture again.
- `src/renderer/scenes.js` lets the graphics card draw the themes that really move, each described in its own `scene-*.js`. Without a usable graphics card they show a still picture. `node build/earth.mjs` rolls the picture of Earth out again into land and clouds, to wrap around the globe. `node build/photos.mjs mountains aurora bay noise`, and then `still-mountains still-aurora`, cuts the pictures of Mountains, Northern lights and Golden Gate into layers again. `node build/paintings.mjs blossom lake town canal bay neon` makes the pictures and movement maps from `build/paintings` again.
- `src/renderer/viewer` is one document. `safety.js` makes the recovery copies, `ocr.js` reads scans. `selecting.js` lets the text selection follow the mouse and draws it. `marks.js` finds the words under every highlight, for the study summary in `study.js` and the test in `quiz.js`. `pages.js` changes pages, `appearance.js` draws text boxes with letters PDF.js can’t write, and `proof.js` checks that what was saved can be read back.
- `src/renderer/viewer/black-out.js` makes the blacked-out copy and checks it afterwards. `redact-pdf.mjs` takes everything of a page out of the file: it keeps what is known to be harmless and drops the rest. `redact-text.mjs` looks for hidden words elsewhere. `viewer/link-preview.js` shows where a link leads.

- `src/main/library.js` remembers the last session, closed tabs, pinned documents and where reading aloud stopped. `src/renderer/speech.js` is the player, `speech-text.mjs` turns a page into sentences, `speech-tables.mjs` finds the tables on it, `speech-math.mjs` the fractions and roots, and `viewer/reading.js` marks what is read. `src/renderer/palette.js` is the window behind Ctrl+K; its commands are the same ones as in the menus (`COMMANDS` in `viewer.js` and `windowCommands` in `shell.js`).

- `src/main/voice-files.js` gets the natural voices from the release `voices-2` and checks them against `voices.json`. `speaker.js` starts a process for them (`voice-process.js`) and ends it after three minutes of rest. `voice-engine.js` makes the sound `voice-text.js` turns numbers into words and `voice-math.js` formulas. `src/renderer/natural.js` plays it. `recording.js` has it make a sound file, which `m4a.mjs` puts together.

The natural voices are made by [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) of Kyutai ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), which forbids harmful use. `build/voices.py` turns Kyutai's own files into the ones that Blad downloads. Daan comes from the [CML-TTS dataset](https://huggingface.co/datasets/ylacombe/cml-tts) and Alba is voiced by Alba MacKenna, both CC BY 4.0. They run on [ONNX Runtime](https://onnxruntime.ai) (MIT).

Settings, the recent files list and saved signatures (encrypted for your Windows account) are in `%APPDATA%\Blad`. So are `session.json` (with the one before it in `session.previous.json`), `closed.json`, `pinned.json`, `habits.json`, `study.json` (study time), `sync.json` (what this computer shares, if you use sync) and the pictures in `thumbnails`. The natural voices are in `voices`. The lists hold where files are and where you were in them, never their text; only the pictures show a first page. **Settings > Privacy** clears each of them.

If `npm run dist` stops with `spawn EPERM`, Windows refused to start the freshly built program, most likely because a virus scanner was still checking it. Wait a moment and run it again.
