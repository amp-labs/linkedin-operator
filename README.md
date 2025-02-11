# LinkedIn Operator Agent

An AI-powered LinkedIn automation tool that helps you prospect and manage connections using natural language commands. Built with [Next.js](https://nextjs.org), [Browserbase](https://browserbase.com), [Supabase](https://supabase.com), and [Ampersand](https://ampersand.com).

## Features

- 🤖 Natural language control of LinkedIn automation
- 🔄 Automated connection data extraction from LinkedIn feed
- 💾 Data storage in Supabase database
- 🔄 Automatic syncing with HubSpot
- 🔒 Secure credential management
- 🎯 Easy-to-use interface

## Tech Stack

- **Frontend**: Next.js, TypeScript, Framer Motion
- **Backend**: Next.js API Routes
- **Database**: Supabase
- **Browser Automation**: Browserbase
- **Integration**: Ampersand
- **AI**: OpenAI GPT-4o

## Prerequisites

Before you begin, ensure you have:

- Node.js (v16 or higher)
- npm or pnpm
- A Supabase account
- A Browserbase account
- An Ampersand account
- An OpenAI API key

## Environment Variables

Create a `.env` file in the root directory with:


```bash
env
OPENAI_API_KEY=your_openai_api_key
SUPABASE_URL=your_supabase_url
SUPABASE_KEY=your_supabase_anon_key
BROWSERBASE_API_KEY=your_browserbase_api_key
AMPERSAND_API_KEY=your_ampersand_api_key
```

### Run the development server:

`pnpm dev`


Then open [http://localhost:3000](http://localhost:3000) in your browser.

### Database Setup

1. Create a new project in Supabase
2. Create a `connections` table with the following schema:

```sql
create table connections (
    id uuid default uuid_generate_v4() primary key,
    name text not null,
    bio text,
    profile_url text,
    additional_data jsonb,
    created_at timestamp with time zone default timezone('utc'::text, now()) not null
);
```


## Usage

1. Open the application in your browser
2. Enter your LinkedIn automation goal in natural language
3. Click "Run" or press Cmd/Ctrl + Enter
4. Watch as the AI operator performs the requested actions
5. View extracted data in your Supabase dashboard
6. Check HubSpot for synced connections

Example commands:
- "Find 2 connections from my LinkedIn feed"
- "Extract profiles of people who work at Google"
- "Save my recent connections to the database"


## Acknowledgments

- [Browserbase](https://browserbase.com) for browser automation
- [Supabase](https://supabase.com) for database management
- [Ampersand](https://ampersand.com) for integration capabilities

A huge shoutout to  [Open Operator](https://github.com/browserbase/open-operator?tab=readme-ov-file) repo by BrowserBase on which this project is based! 🎉 