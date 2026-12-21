// 4-bit rising-edge D flip-flop register.
module dff_register4(input clk, input [3:0] d, output reg [3:0] q);
  always @(posedge clk) q <= d;
endmodule
