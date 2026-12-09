# Veracite

An originality and integrity checker that runs entirely in the browser. Documents never leave the user's machine; only short search phrases and reference details are sent to public lookup services.

## What it checks

- **Matching sources**: word-for-word and reworded passages, compared against Wikipedia, OpenAlex academic abstracts, the open web (optional Google Programmable Search key) and other submissions.
- **AI writing signals**: style signals (sentence rhythm, stock phrasing, transitions) plus an optional in-browser language-model scan (distilGPT-2, about 87 MB, downloaded once).
- **Integrity flags**: look-alike letters from other alphabets, invisible characters, hidden white or tiny text in .docx files, image-only PDF pages, paraphrasing-tool phrases, AI chat leftovers, sudden style changes.
- **References**: each reference is looked up in CrossRef, flagging DOIs that don't exist and works that can't be found; in-text citations are checked against the list.
- **Classmates**: each submission is also compared with the other submissions in this browser.

## How it works

- **Assignments and submissions**: add a class's files in one go; student names are guessed from file names like `Name - Title.docx`. Each row shows Similarity, AI writing and Flags scores.
- **Original layout**: reports show Word and PDF files as they look, not as extracted text, with matches highlighted on the page.
- **Three reports**: Similarity (sources, colour-coded matches, source excerpts), AI writing (paragraph shading and the signals behind the score) and Flags (integrity flags and reference checks).
- **Home and insights**: a home page explaining each check, plus an Insights tab for each assignment with: score trends, papers needing a closer look, score spread, common flags, most-matched sources and scores by student.
- **Exports**: PDF report with a cover summary, the original file, report data as JSON and a CSV of scores per assignment.

Files: .docx, .pdf, .odt, .rtf, .html, .txt and .md, up to 250 MB.

## Run locally

The app uses JavaScript modules, so it must be served over HTTP:

```
python3 -m http.server 8765
```

Then open http://localhost:8765.

## Publish on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open Settings, then Pages, and choose "Deploy from a branch" with the main branch and the root folder.

## Limits

AI writing signals are statistical indicators, not proof of authorship. Similarity coverage depends on the free sources searched; there is no shared database of other schools' submissions.
