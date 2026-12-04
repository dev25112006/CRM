import assert from "node:assert/strict";
import test from "node:test";
import { configureNodePostgresTls, hasPostgresTls } from "../src/prisma/prisma.service.js";

test("production PostgreSQL TLS policy", async (suite) => {
  await suite.test("accepts encrypted connection modes", () => {
    assert.equal(hasPostgresTls("postgresql://db.example/crm?sslmode=require"), true);
    assert.equal(hasPostgresTls("postgresql://db.example/crm?sslmode=verify-ca"), true);
    assert.equal(hasPostgresTls("postgresql://db.example/crm?sslmode=verify-full"), true);
    assert.equal(hasPostgresTls("postgresql://db.example/crm?sslmode=VERIFY-FULL"), true);
  });

  await suite.test("rejects connections that can downgrade or omit TLS", () => {
    assert.equal(hasPostgresTls("postgresql://localhost/crm"), false);
    assert.equal(hasPostgresTls("postgresql://localhost/crm?sslmode=disable"), false);
    assert.equal(hasPostgresTls("postgresql://localhost/crm?sslmode=prefer"), false);
  });

  await suite.test("rejects invalid URLs", () => {
    assert.equal(hasPostgresTls("not a database URL"), false);
  });
});

test("Node PostgreSQL TLS compatibility", async (suite) => {
  await suite.test("uses libpq require semantics for private-CA poolers", () => {
    const configured = new URL(configureNodePostgresTls("postgresql://db.example/crm?sslmode=require"));
    assert.equal(configured.searchParams.get("sslmode"), "require");
    assert.equal(configured.searchParams.get("uselibpqcompat"), "true");
  });

  await suite.test("preserves stronger TLS modes without changing their verification", () => {
    const connectionString = "postgresql://db.example/crm?sslmode=verify-full&sslrootcert=ca.crt";
    assert.equal(configureNodePostgresTls(connectionString), connectionString);
  });
});
