import {sqliteTable,text,integer,uniqueIndex,index} from "drizzle-orm/sqlite-core";
export const plans=sqliteTable("plans",{
 code:text("code").primaryKey(),title:text("title").notNull(),quota:integer("quota").notNull(),exportable:integer("exportable").notNull()
});
export const members=sqliteTable("members",{
 id:text("id").primaryKey(),alias:text("alias").notNull(),plan:text("plan").notNull().references(()=>plans.code),preference:text("preference").notNull(),status:text("status").notNull(),created:integer("created").notNull()
});
export const tasks=sqliteTable("tasks",{
 id:text("task_id").primaryKey(),trace:text("trace_id").notNull().unique(),member:text("member_id").notNull().references(()=>members.id),
 nonce:text("nonce").notNull().unique(),question:text("question").notNull(),state:text("state").notNull(),area:text("area"),kind:text("kind").notNull(),
 plan:text("plan").notNull(),report:text("report"),created:integer("created").notNull(),changed:integer("changed").notNull(),revision:integer("revision").notNull()
},t=>[index("by_member").on(t.member,t.created)]);
export const ledger=sqliteTable("quota_ledger",{task:text("task_id").primaryKey().references(()=>tasks.id),member:text("member_id").notNull().references(()=>members.id),state:text("status").notNull(),at:integer("at").notNull()});
export const events=sqliteTable("events",{seq:integer("seq").primaryKey({autoIncrement:true}),task:text("task_id").references(()=>tasks.id),member:text("member_id").notNull().references(()=>members.id),channel:text("channel").notNull(),actor:text("actor").notNull(),title:text("title").notNull(),payload:text("payload").notNull(),at:integer("at").notNull()});
export const requests=sqliteTable("plan_requests",{id:text("id").primaryKey(),member:text("member_id").notNull().references(()=>members.id),target:text("target").notNull().references(()=>plans.code),state:text("status").notNull(),at:integer("at").notNull()});
// D1 batches are atomic. A failed precondition aborts the batch before a stale write.
import { check } from "drizzle-orm/sqlite-core";
import {sql} from "drizzle-orm";
export const guard=sqliteTable('write_guard',{key:integer('key').primaryKey(),ok:integer('ok').notNull()},t=>[check('precondition',sql`${t.ok}=1`)]);
export const staff=sqliteTable('staff_sessions',{token:text('token').primaryKey(),expires:integer('expires').notNull()});
