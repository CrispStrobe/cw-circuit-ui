// 4-bit synchronous counter with synchronous active-high reset.
module counter4(input clk, input rst, output reg [3:0] q);
  always @(posedge clk) begin
    if (rst) q <= 4'b0000;
    else q <= q + 4'd1;
  end
endmodule
