# Shelfkin

Shelfkin is an app for managing a household pantry. It has an Expo / React Native front-end and Go backend.

## Repository layout

- `app/` contains the Expo and React Native front-end code.
- `api/` contains the Go backend code.
    -`api/db/migrations/` contains the database migrations
- `infra/` contains the Terraform code for the production GCP and Firebase project.
- `openapi/` contains the API contract that the Go server interface and the app's types are generated from.

## Orchestration

Reference `docs/process.md` to see how work is organized and how features should be implemented

## Expo conventions

Reference `app/AGENTS.md` for context only when modifying Expo/React Native code.

## General conventions

- When updating the README.md, make sure to clearly separate instructions between local development and production setup. Put local setup instructions under the `##Local development` section, put production setup instructions under the `##Production` section.
- When writing comments, use the ASD-STE100 standard