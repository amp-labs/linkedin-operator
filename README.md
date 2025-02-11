<br/>
<div align="center">
    <a href="https://www.withampersand.com/?utm_source=github&utm_medium=readme&utm_campaign=operator-repo&utm_content=logo">
    <img src="https://res.cloudinary.com/dycvts6vp/image/upload/v1723671980/ampersand-logo-black.svg" height="30" align="center" alt="Ampersand logo" >
    </a>
<br/>
<br/>
<div align="center">

[![Star us on GitHub](https://img.shields.io/github/stars/amp-labs/connectors?color=FFD700&label=Stars&logo=Github)](https://github.com/amp-labs/connectors) [![Discord](https://img.shields.io/badge/Join%20The%20Community-black?logo=discord)](https://discord.gg/BWP4BpKHvf) [![Documentation](https://img.shields.io/badge/Read%20our%20Documentation-black?logo=book)](https://docs.withampersand.com) ![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg) <img src="https://img.shields.io/static/v1?label=license&message=MIT&color=white" alt="License">
</div>

</div>

# LinkedIn Operator Agent

A LinkedIn browser agent tool that helps you prospect and manage connections using natural language commands. Built with [Next.js](https://nextjs.org), [Browserbase](https://browserbase.com), [Supabase](https://supabase.com), [AI SDK](https://sdk.vercel.ai/) and [Ampersand](https://withampersand.com).

## Features

- 🤖 Natural language control of LinkedIn automation
- 🔄 Automated connection data extraction from LinkedIn feed
- 💾 Data storage in Supabase database
- 🔄 Automatic syncing with HubSpot, Powered by [Ampersand](https://withampersand.com)

## Tech Stack

- **Frontend**: Next.js, TypeScript
- **Framework**: Next.js / AI SDK by Vercel
- **Database**: Supabase
- **Browser Automation**: Browserbase
- **Integration**: Ampersand
- **AI**: OpenAI GPT-4o


## Environment Variables

Create a `.env` file in the root directory with:


```bash
# OpenAI API Configuration
OPENAI_API_KEY=your_openai_api_key_here

# Browserbase Configuration
BROWSERBASE_API_KEY=your_browserbase_api_key_here
BROWSERBASE_PROJECT_ID=your_browserbase_project_id_here


# Supabase Configuration
SUPABASE_URL=
SUPABASE_KEY=

# Amperand Configuration (Sign up here to get started: https://dashboard.withampersand.com/sign-up)
NEXT_PUBLIC_AMPERAND_API_KEY=
NEXT_PUBLIC_AMPERAND_PROJECT_ID=

NEXT_PUBLIC_AMPERAND_HUBSPOT_INTEGRATION_ID=
NEXT_PUBLIC_AMPERAND_GROUP_REF=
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
- "Find 2 connections from my LinkedIn feed, save them & sync it to my HubSpot"
- "Connect with 10 CTOs by searching and sync them as contacts to my CRM"
- "Save my recent connections to the database"


## Acknowledgments

- [Browserbase](https://browserbase.com) for browser automation
- [Supabase](https://supabase.com) for database management
- [Ampersand](https://ampersand.com) for integration capabilities
- A  shoutout to  [Open Operator](https://github.com/browserbase/open-operator?tab=readme-ov-file) repo by BrowserBase on which this project is based! 🎉 