using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Planora.Todo.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPersonalFocusJournal : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "focus_journals",
                schema: "todo",
                columns: table => new
                {
                    OwnerId = table.Column<Guid>(type: "uuid", nullable: false),
                    Revision = table.Column<long>(type: "bigint", nullable: false),
                    LastCommandUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_focus_journals", x => x.OwnerId);
                });

            migrationBuilder.CreateTable(
                name: "focus_plans",
                schema: "todo",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    OwnerId = table.Column<Guid>(type: "uuid", nullable: false),
                    From = table.Column<DateOnly>(type: "date", nullable: false),
                    TimeZone = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    OriginalCount = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_focus_plans", x => x.Id);
                    table.ForeignKey(
                        name: "FK_focus_plans_focus_journals_OwnerId",
                        column: x => x.OwnerId,
                        principalSchema: "todo",
                        principalTable: "focus_journals",
                        principalColumn: "OwnerId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "focus_sessions",
                schema: "todo",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    OwnerId = table.Column<Guid>(type: "uuid", nullable: false),
                    TaskId = table.Column<Guid>(type: "uuid", nullable: false),
                    StartedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    RunningSinceUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    EndedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    OpenOwnerId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_focus_sessions", x => x.Id);
                    table.CheckConstraint("ck_focus_session_state", "((\"EndedAtUtc\" IS NULL) AND (\"OpenOwnerId\" IS NOT NULL) AND (\"OpenOwnerId\" = \"OwnerId\")\n    AND ((\"RunningSinceUtc\" IS NULL) OR (\"RunningSinceUtc\" >= \"StartedAtUtc\")))\nOR ((\"EndedAtUtc\" IS NOT NULL) AND (\"EndedAtUtc\" >= \"StartedAtUtc\")\n    AND (\"OpenOwnerId\" IS NULL) AND (\"RunningSinceUtc\" IS NULL))");
                    table.ForeignKey(
                        name: "FK_focus_sessions_TodoItems_TaskId",
                        column: x => x.TaskId,
                        principalSchema: "todo",
                        principalTable: "TodoItems",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_focus_sessions_focus_journals_OwnerId",
                        column: x => x.OwnerId,
                        principalSchema: "todo",
                        principalTable: "focus_journals",
                        principalColumn: "OwnerId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "focus_plan_items",
                schema: "todo",
                columns: table => new
                {
                    PlanId = table.Column<Guid>(type: "uuid", nullable: false),
                    TaskId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_focus_plan_items", x => new { x.PlanId, x.TaskId });
                    table.ForeignKey(
                        name: "FK_focus_plan_items_TodoItems_TaskId",
                        column: x => x.TaskId,
                        principalSchema: "todo",
                        principalTable: "TodoItems",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_focus_plan_items_focus_plans_PlanId",
                        column: x => x.PlanId,
                        principalSchema: "todo",
                        principalTable: "focus_plans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "focus_intervals",
                schema: "todo",
                columns: table => new
                {
                    SessionId = table.Column<Guid>(type: "uuid", nullable: false),
                    StartedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    EndedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_focus_intervals", x => new { x.SessionId, x.StartedAtUtc });
                    table.CheckConstraint("ck_focus_interval_order", "\"EndedAtUtc\" > \"StartedAtUtc\"");
                    table.ForeignKey(
                        name: "FK_focus_intervals_focus_sessions_SessionId",
                        column: x => x.SessionId,
                        principalSchema: "todo",
                        principalTable: "focus_sessions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "focus_receipts",
                schema: "todo",
                columns: table => new
                {
                    OwnerId = table.Column<Guid>(type: "uuid", nullable: false),
                    CommandId = table.Column<Guid>(type: "uuid", nullable: false),
                    Fingerprint = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Revision = table.Column<long>(type: "bigint", nullable: false),
                    AcceptedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    SessionId = table.Column<Guid>(type: "uuid", nullable: true),
                    PreviousSessionId = table.Column<Guid>(type: "uuid", nullable: true),
                    PlanId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_focus_receipts", x => new { x.OwnerId, x.CommandId });
                    table.ForeignKey(
                        name: "FK_focus_receipts_focus_journals_OwnerId",
                        column: x => x.OwnerId,
                        principalSchema: "todo",
                        principalTable: "focus_journals",
                        principalColumn: "OwnerId",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_focus_receipts_focus_plans_PlanId",
                        column: x => x.PlanId,
                        principalSchema: "todo",
                        principalTable: "focus_plans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_focus_receipts_focus_sessions_PreviousSessionId",
                        column: x => x.PreviousSessionId,
                        principalSchema: "todo",
                        principalTable: "focus_sessions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_focus_receipts_focus_sessions_SessionId",
                        column: x => x.SessionId,
                        principalSchema: "todo",
                        principalTable: "focus_sessions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_focus_plan_items_TaskId",
                schema: "todo",
                table: "focus_plan_items",
                column: "TaskId");

            migrationBuilder.CreateIndex(
                name: "IX_focus_plans_OwnerId",
                schema: "todo",
                table: "focus_plans",
                column: "OwnerId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_focus_receipts_OwnerId_AcceptedAtUtc",
                schema: "todo",
                table: "focus_receipts",
                columns: new[] { "OwnerId", "AcceptedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_focus_receipts_PlanId",
                schema: "todo",
                table: "focus_receipts",
                column: "PlanId");

            migrationBuilder.CreateIndex(
                name: "IX_focus_receipts_PreviousSessionId",
                schema: "todo",
                table: "focus_receipts",
                column: "PreviousSessionId");

            migrationBuilder.CreateIndex(
                name: "IX_focus_receipts_SessionId",
                schema: "todo",
                table: "focus_receipts",
                column: "SessionId");

            migrationBuilder.CreateIndex(
                name: "IX_focus_sessions_OpenOwnerId",
                schema: "todo",
                table: "focus_sessions",
                column: "OpenOwnerId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_focus_sessions_OwnerId_EndedAtUtc",
                schema: "todo",
                table: "focus_sessions",
                columns: new[] { "OwnerId", "EndedAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_focus_sessions_TaskId",
                schema: "todo",
                table: "focus_sessions",
                column: "TaskId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "focus_intervals",
                schema: "todo");

            migrationBuilder.DropTable(
                name: "focus_plan_items",
                schema: "todo");

            migrationBuilder.DropTable(
                name: "focus_receipts",
                schema: "todo");

            migrationBuilder.DropTable(
                name: "focus_plans",
                schema: "todo");

            migrationBuilder.DropTable(
                name: "focus_sessions",
                schema: "todo");

            migrationBuilder.DropTable(
                name: "focus_journals",
                schema: "todo");
        }
    }
}
